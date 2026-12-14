# FORDIV Gestion

Application de gestion de FORDIV (ventes, stock par lots et péremption, clients et crédits) pour **web et Android**, conçue pour fonctionner **entièrement sans connexion**, avec une **synchronisation facultative par Wi-Fi local** : le PC Windows est le poste principal, les téléphones s'y relient avec un code d'association (même principe que GS ENVOL, sans serveur internet).

Voir [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) pour les choix techniques et la gestion des conflits.

## Démarrer (développement)

Prérequis : Node.js 24 et npm 11.

```bash
npm install
npm run dev            # application sur http://localhost:5173
npm test               # tests (calculs, chiffrement, scénarios hors ligne PC + téléphones)
npm run desktop        # version Windows (Electron)
```

Aucun code par défaut : au premier lancement, la gestionnaire crée son compte et son code secret (ou fait « Rejoindre » pour récupérer les comptes d'un autre appareil via la synchro). Les comptes vendeurs se créent dans Paramètres.

Synchro : sur le PC, Paramètres › Synchronisation › « Faire de ce PC le poste principal » affiche l'adresse et le code ; sur le téléphone, « Rejoindre » ou Paramètres › Synchronisation, saisir l'adresse et le code.

## Android

```bash
npm run android:sync -w @fordiv/client   # build web + copie dans le projet Android
npm run android:open -w @fordiv/client   # ouvre Android Studio (Run ▶ ou Build › APK)
```

La CI GitHub produit aussi un APK de test (artefact `fordiv-android-debug`).

## Windows

```bash
npm run dist:win -w @fordiv/desktop   # installateur + version portable dans apps/desktop/release
```

Le workflow GitHub « release » compile l'installateur Windows et l'APK Android et les publie dans une pré-version `test-N`.
