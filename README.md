# Annonces de restock manuelles sur Discord

Ce dossier contient les fichiers prêts à envoyer sur GitHub et à déployer comme Cloudflare Worker.

La commande privée `/restock` affiche les produits configurés. Tu en choisis un, puis tu confirmes ou tu annules. La confirmation publie une annonce avec `@everyone` et un lien direct vers le produit.

**Aucune connexion à SellAuth n’est faite.** Le Worker ne lit ni ne modifie les produits ou le stock SellAuth. Tu ajoutes toi-même les produits et leurs liens dans sa configuration.

## Ce qui est déjà configuré

- ID du serveur Discord : `1518624035460878367`
- ID autorisé à utiliser `/restock` : `1223594249761587272`
- Le Worker refuse les demandes venant d’autres utilisateurs ou d’autres serveurs.

Il reste à ajouter les liens de tes produits et à créer/configurer ton application Discord et ton compte Cloudflare. **Ne m’envoie jamais ton bot token.**

## 1. Ajouter tes produits

Ouvre `wrangler.toml` et remplace `PRODUCTS_JSON = "[]"` par ta liste. Exemple :

```toml
PRODUCTS_JSON = '[{"name":"Spotify Premium 12m FA Acc","url":"https://LIEN-DIRECT-DE-TA-BOUTIQUE","price":"0.99 EUR","imageUrl":"https://LIEN-DE-L-IMAGE"}]'
```

Remplace les deux URL d’exemple par les vraies URL. `name` et `url` sont obligatoires; `price` et `imageUrl` sont facultatifs. Pour plusieurs produits, ajoute plusieurs objets dans le tableau JSON. Discord permet au maximum 25 produits dans le menu.

Tes deux identifiants Discord sont déjà inscrits dans `wrangler.toml`. Ne remplace pas `ALLOWED_GUILD_ID` ni `ALLOWED_USER_IDS`.

## 2. Créer l’application Discord

1. Ouvre le [portail développeur Discord](https://discord.com/developers/applications) et crée une application.
2. Dans **General Information**, copie **Application ID** et **Public Key**.
3. Dans l’onglet **Bot**, crée ou réinitialise le bot token. Garde-le privé.
4. Ajoute l’application à ton serveur avec les scopes `bot` et `applications.commands`.
5. Dans le salon où tu veux publier les annonces, autorise le bot à voir le salon, envoyer des messages, intégrer des liens et mentionner `@everyone`.

Le bot token sert seulement à enregistrer `/restock` une fois depuis ton ordinateur. **Il ne sera pas ajouté à Cloudflare.**

## 3. Enregistrer la commande `/restock`

Dans ton terminal, va dans le dossier du Worker :

```sh
cd manual-restock-announcer
cp .command.env.example .command.env
```

Ouvre `.command.env` et remplace :

- `DISCORD_APPLICATION_ID` par l’Application ID copié dans le portail Discord;
- `DISCORD_BOT_TOKEN` par le bot token.

L’ID du serveur est déjà rempli dans ce fichier. `.command.env` est ignoré par Git : ne le publie pas.

Installe les outils et enregistre la commande :

```sh
npm install
npm run register-command
```

Le script crée ou met à jour uniquement la commande `/restock` et conserve les autres commandes de ton application.

## 4. Envoyer les fichiers sur GitHub

Décompresse l’archive, puis envoie le contenu du dossier `manual-restock-announcer/` à la racine de ton dépôt GitHub. Ne publie jamais `.command.env` ni `.dev.vars`.

Pour un déploiement GitHub avec Cloudflare Workers Builds, choisis `.` comme dossier racine du Worker.

Tu peux aussi déployer directement depuis ton terminal; passe à l’étape suivante.

## 5. Déployer sur Cloudflare Workers

Si tu déploies depuis le terminal, depuis le dossier du Worker :

```sh
npx wrangler deploy
```

Si Cloudflare demande une connexion, suis les instructions affichées. Ensuite, enregistre la Public Key comme secret Cloudflare :

```sh
npx wrangler secret put DISCORD_PUBLIC_KEY
```

Colle la **Public Key** du portail Discord quand le terminal la demande. Puis redéploie :

```sh
npx wrangler deploy
```

Cette clé est différente du bot token. Ne mets pas le bot token dans les secrets Cloudflare.

## 6. Relier Discord au Worker

Après le déploiement, copie l’URL du Worker affichée par Wrangler. Dans le portail développeur Discord :

1. Ouvre **General Information**.
2. Dans **Interactions Endpoint URL**, colle l’URL du Worker suivie de `/interactions`, par exemple `https://NOM-DU-WORKER.workers.dev/interactions`.
3. Enregistre. Discord vérifie automatiquement l’adresse.

## 7. Utiliser et tester

Dans le serveur configuré, lance `/restock`, choisis un produit, puis clique sur **Announce restock** ou **Cancel**.

**Attention : confirmer publie réellement une annonce et mentionne `@everyone`.** Fais d’abord un essai dans un salon de test.

Le Worker ne suit pas le stock et n’envoie rien automatiquement. Pour changer le catalogue, modifie `PRODUCTS_JSON` dans `wrangler.toml`, puis redéploie le Worker.

## Vérifier les fichiers

Depuis `manual-restock-announcer/`, les commandes suivantes lancent les tests locaux :

```sh
npm install
npm test
```

Les tests n’utilisent aucun compte SellAuth, bot token, ni publication Discord réelle.
