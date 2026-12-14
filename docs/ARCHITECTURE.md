# Architecture — FORDIV Gestion

## Choix de la stack

| Besoin | Choix | Pourquoi |
|---|---|---|
| Web + Android, une seule base de code | **React + TypeScript**, empaqueté en **PWA** (web) et en **APK via Capacitor** (Android) | Le prototype validé est en HTML/JS : on garde ses écrans tels quels. Une PWA s'installe sur le PC du point de vente sans magasin d'applications, l'APK Capacitor reprend exactement le même code. Flutter Web reste plus lourd et sa base SQLite web demande un montage WASM fragile. |
| Base locale | **IndexedDB via Dexie** | Transactions, index, persistance demandée au navigateur (`navigator.storage.persist`). Dans l'APK, la base vit dans le stockage privé de l'application. |
| Windows | **Electron** (`apps/desktop`) qui embarque la même application | Installateur `.exe` classique ; le PC devient le **poste principal** de la synchro. |
| Synchro | **Wi-Fi local, sans serveur internet** (même modèle que GS ENVOL) | Pas d'abonnement ni d'hébergement : le PC du point de vente sert de relais, les téléphones s'y relient avec un code d'association. |
| Code partagé | `packages/shared` | Modèle de données, horloge HLC, protocole, chiffrement et règles métier identiques sur tous les appareils. |

## Principes « hors ligne d'abord »

1. **La base locale est la source de vérité.** L'interface ne lit et n'écrit que dans la base de l'appareil. Aucune action n'attend le réseau.
2. **File d'envoi transactionnelle (outbox).** Chaque écriture enregistre la donnée *et* une entrée d'envoi dans la même transaction. Plusieurs modifications du même enregistrement fusionnent en une seule entrée.
3. **Horodatage HLC** (horloge logique hybride) sur chaque enregistrement : ordre fiable même si l'heure d'un téléphone est fausse ou recule.
4. **Synchro envoi puis réception en un seul échange**, idempotente, par lots, avec curseur du PC (`seq`). Le curseur et les données reçues sont enregistrés dans la même transaction : une coupure au milieu ne perd rien et ne duplique rien.
5. **Reprise automatique** : retour du réseau, toutes les 3 min, 5 s après une modification, bouton manuel. Délai croissant en cas d'échec (15 s → 3 min).
6. **L'application s'ouvre sans réseau** (service worker Workbox côté web, fichiers embarqués dans l'APK).

## Gestion des conflits

| Type de donnée | Exemples | Règle |
|---|---|---|
| Journaux d'événements (immuables) | ventes, mouvements de stock, paiements, dépenses | Identifiants UUID générés sur l'appareil, jamais modifiés ⇒ la synchro fait l'**union** : pas de conflit possible. |
| Stock | — | **Jamais stocké**, toujours recalculé = somme des mouvements. Deux ventes hors ligne du même lot se cumulent correctement. |
| Données de référence | produits, prix, photos, clients, comptes | **Dernier écrit gagne** (HLC), sur l'enregistrement entier. |
| Suppressions | — | Suppression logique (`deleted: true`) propagée comme une modification. |
| Contraintes métier après fusion | stock négatif si deux appareils vendent le dernier article hors ligne | Pas de blocage : la quantité négative est **signalée** (pastille rouge) pour régularisation par inventaire. |

Les données initiales (catalogue, lieux, client « comptoir » ; aucun compte par défaut) ont des identifiants fixes et l'horodatage `HLC_ZERO` : deux appareils installés hors ligne créent les mêmes enregistrements, sans doublon.

Les numéros de vente sont uniques sans réseau : préfixe de l'appareil + compteur (`PV1-0042`), le préfixe se règle dans Paramètres.

## Synchro Wi-Fi (modèle GS ENVOL)

- **Poste principal** : le PC Windows (Paramètres › Synchronisation › « Faire de ce PC le poste principal »). Il ouvre un petit serveur sur le port **47820** du réseau local et affiche son adresse et un **code d'association** de 16 caractères.
- **Téléphones** : saisie une seule fois de l'adresse du PC (ou bouton « Rechercher ») et du code. Ensuite la synchro est automatique dès que le téléphone est sur le même Wi-Fi.
- **Chiffrement** : chaque message est chiffré en AES-256-GCM avec une clé dérivée du code (PBKDF2, 100 000 itérations). Sans le bon code, le PC refuse l'échange.
- **Sans Wi-Fi commun** : fichier d'échange chiffré `.fordiv` (export puis import), à passer par Google Drive, WhatsApp ou clé USB.
- L'installateur Windows ajoute la règle de pare-feu « FORDIV Gestion - synchro » (TCP 47820, réseaux privés).

```
GET  http://<pc>:47820/fordiv/hello   → { app: "fordiv", name }
POST http://<pc>:47820/fordiv/sync    corps = FDSYNC1:<chiffré>{ protocol, deviceId, deviceName, changes, since }
                                      → FDSYNC1:<chiffré>{ applied, changes, cursor, hasMore, hubName, hubHlc }
```

Le PC n'a pas de file d'envoi : il tient un journal (`changelog`, numéroté) de tout ce qu'il connaît et sert à chaque téléphone ce qui a changé depuis son curseur. Les codes PIN ne circulent qu'en empreinte PBKDF2.

## Arborescence

```
packages/shared   modèle, HLC, protocole, chiffrement, stock/FEFO, PIN, données initiales
apps/client       application React (PWA) + projet Android Capacitor (android/)
apps/desktop      version Windows (Electron) + serveur Wi-Fi du poste principal
```

## Prochaines étapes

Caisse (clôture du jour) et dépenses, inventaire, rapports mensuels PDF, scan code-barres par caméra, relances crédits groupées, import/restauration de sauvegarde.
