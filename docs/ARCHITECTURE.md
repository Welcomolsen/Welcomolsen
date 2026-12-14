# Architecture — FORDIV Gestion

## Choix de la stack

| Besoin | Choix | Pourquoi |
|---|---|---|
| Web + Android, une seule base de code | **React + TypeScript**, empaqueté en **PWA** (web) et en **APK via Capacitor** (Android) | Le prototype validé est en HTML/JS : on garde ses écrans tels quels. Une PWA s'installe sur le PC du point de vente sans magasin d'applications, l'APK Capacitor reprend exactement le même code. Flutter Web reste plus lourd et sa base SQLite web demande un montage WASM fragile. |
| Base locale | **IndexedDB via Dexie** | Transactions, index, persistance demandée au navigateur (`navigator.storage.persist`). Dans l'APK, la base vit dans le stockage privé de l'application. |
| Serveur de synchro | **Node 24 + Fastify + SQLite** (`node:sqlite`, aucune dépendance native) | 1 à 2 utilisateurs : un seul fichier `.db`, facile à sauvegarder, tourne sur le plus petit VPS OVH. |
| Code partagé | `packages/shared` | Modèle de données, horloge HLC, protocole et règles métier identiques côté appareil et serveur. |

## Principes « hors ligne d'abord »

1. **La base locale est la source de vérité.** L'interface ne lit et n'écrit que dans la base de l'appareil. Aucune action n'attend le réseau.
2. **File d'envoi transactionnelle (outbox).** Chaque écriture enregistre la donnée *et* une entrée d'envoi dans la même transaction. Plusieurs modifications du même enregistrement fusionnent en une seule entrée.
3. **Horodatage HLC** (horloge logique hybride) sur chaque enregistrement : ordre fiable même si l'heure d'un téléphone est fausse ou recule.
4. **Synchro push puis pull**, idempotente, par lots, avec curseur serveur (`seq`). Le curseur et les données reçues sont enregistrés dans la même transaction : une coupure au milieu ne perd rien et ne duplique rien.
5. **Reprise automatique** : retour du réseau, toutes les 2 min, quelques secondes après une modification, bouton manuel. Délai croissant en cas d'échec (5 s → 5 min).
6. **L'application s'ouvre sans réseau** (service worker Workbox côté web, fichiers embarqués dans l'APK).

## Gestion des conflits

| Type de donnée | Exemples | Règle |
|---|---|---|
| Journaux d'événements (immuables) | ventes, mouvements de stock, paiements, dépenses | Identifiants UUID générés sur l'appareil, jamais modifiés ⇒ la synchro fait l'**union** : pas de conflit possible. |
| Stock | — | **Jamais stocké**, toujours recalculé = somme des mouvements. Deux ventes hors ligne du même lot se cumulent correctement. |
| Données de référence | produits, prix, photos, clients, comptes | **Dernier écrit gagne** (HLC), sur l'enregistrement entier. |
| Suppressions | — | Suppression logique (`deleted: true`) propagée comme une modification. |
| Contraintes métier après fusion | stock négatif si deux appareils vendent le dernier article hors ligne | Pas de blocage : la quantité négative est **signalée** (pastille rouge) pour régularisation par inventaire. |

Les données initiales (catalogue, lieux, comptes par défaut) ont des identifiants fixes et l'horodatage `HLC_ZERO` : deux appareils installés hors ligne créent les mêmes enregistrements, sans doublon.

Les numéros de vente sont uniques sans réseau : préfixe de l'appareil + compteur (`PV1-0042`), le préfixe se règle dans Paramètres.

## Protocole

```
POST /api/sync/push   { protocol: 1, deviceId, changes: [{ entity, record }] }
                   →  { applied, skipped, serverHlc }
GET  /api/sync/pull?since=<seq>&limit=500&deviceId=…
                   →  { changes: [{ entity, record, seq }], cursor, hasMore }
GET  /api/health
```

Authentification : `Authorization: Bearer <SYNC_TOKEN>` (jeton partagé saisi une fois par la gestionnaire). Les codes PIN restent locaux et ne sont stockés qu'en empreinte PBKDF2.

## Arborescence

```
packages/shared   modèle, HLC, protocole, stock/FEFO, PIN, données initiales
apps/server       serveur de synchro (Fastify + SQLite) + Dockerfile
apps/client       application React (PWA) + projet Android Capacitor (android/)
deploy/           docker-compose + Caddy (HTTPS) + sauvegarde pour le VPS OVH
```

## Prochaines étapes

Caisse (clôture du jour) et dépenses, inventaire, rapports mensuels PDF, scan code-barres par caméra, relances crédits groupées, import/restauration de sauvegarde, version Windows (la PWA s'installe déjà sur Windows depuis Chrome/Edge).
