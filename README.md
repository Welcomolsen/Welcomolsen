# FORDIV Gestion

Application de gestion de FORDIV (ventes, stock par lots et péremption, clients et crédits) pour **web et Android**, conçue pour fonctionner **entièrement sans connexion**, avec une **synchronisation facultative** entre appareils via un petit serveur hébergé sur OVH.

Voir [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) pour les choix techniques et la gestion des conflits.

## Démarrer (développement)

Prérequis : Node.js 24 et npm 11.

```bash
npm install
npm run dev            # application sur http://localhost:5173
npm test               # tests (calculs, serveur, scénarios hors ligne à 2 appareils)
```

Aucun code par défaut : au premier lancement, la gestionnaire crée son compte et son code secret (ou fait « Rejoindre » pour récupérer les comptes d'un autre appareil via la synchro). Les comptes vendeurs se créent dans Paramètres.

Serveur de synchro en local :

```bash
SYNC_TOKEN=$(openssl rand -hex 24) npm run dev:server   # http://localhost:8787
```

Puis dans l'application : Paramètres › Synchronisation › adresse `http://<ip-du-pc>:8787` + jeton.

## Android

```bash
npm run android:sync -w @fordiv/client   # build web + copie dans le projet Android
npm run android:open -w @fordiv/client   # ouvre Android Studio (Run ▶ ou Build › APK)
```

La CI GitHub produit aussi un APK de test (artefact `fordiv-android-debug`).

## Mise en ligne sur le VPS OVH

```bash
npm ci && npm run build
cd deploy && cp .env.example .env   # renseigner DOMAIN et SYNC_TOKEN
docker compose up -d --build
```

Caddy sert l'application web et le serveur de synchro en HTTPS. `deploy/backup.sh` sauvegarde la base chaque jour (crontab).
