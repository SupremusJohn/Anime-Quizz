# Anime News — Bot de quiz WhatsApp

Bot WhatsApp (Baileys 7.2.4) pour l'événement de Noël d'Anime News : manches quotidiennes, questions surprises,
classements solo et duo. La logique du jeu est dans `src/` et se teste sans WhatsApp (`npm test`).

## Ce que fait le bot

| | |
|---|---|
| **Durée** | 7 jours : jours 1 à 5 = anime (niveaux 1 à 5), jours 6 et 7 = Pokémon (niveaux 3 et 4) |
| **Manche du soir** | Démarre toute seule à 20:30 (rappel 5 min avant). 20 questions, 20 s chacune. **Tous ceux qui répondent juste avant la fin du compte à rebours gagnent les points** (une fois chacun par question). Le bot met une réaction ✅ sur chaque bonne réponse, puis, à la fin du décompte, un seul message : « Bravo @A, @B, @C ! +5 pts chacun » |
| **Questions surprises** | 5 par jour, à des heures imprévues entre 9h30 et 22h30, écarts croissants (1h30, 2h, 2h30, 3h). jusqu'à 2 min pour répondre ; seul le plus rapide gagne et la question se ferme aussitôt : « Félicitations @X ! +5 pts » |
| **Points** | Selon le niveau du jour : niveau 1 = 5, 2 = 6, 3 = 8, 4 = 10, 5 = 12. Les points des questions surprises comptent dans le classement final |
| **Classements** | Solo et duo. Score d'un duo = points des deux partenaires. Les duos se forment entre joueurs (invitation + acceptation) et ne peuvent plus être changés (seul un admin peut en dissoudre un) |
| **Classement final** | Publié automatiquement après la manche du dernier jour ; `-quiz export` donne deux fichiers CSV pour l'affiche |

## Commandes

Joueurs : `-classement`, `-classement duo`, `-score`, `-duo @ami`, `-duo oui`, `-duo non`, `-duo`, `-regles`, `-aide`, `-monid` (voir comment le bot t'identifie)

Admins = admins du groupe, numéros listés dans `PROPRIETAIRES`, ou personnes ajoutées par `-quiz admin @x`. Les numéros de `PROPRIETAIRES` sont comparés sur leurs 8 derniers chiffres : `+225 01 04 52 55 88`, `0104525588` et `04525588` sont équivalents. En cas de refus, `-monid` montre ce que le bot voit (identifiant, numéro détecté) et les journaux affichent une ligne « [Admin] refusé » avec les mêmes informations.

Commandes admin :

| Commande | Effet |
|---|---|
| `-quiz activer` | Fait de CE groupe le groupe de l'événement (à faire une fois) |
| `-quiz statut` | État, planning du jour (heures des questions surprises) |
| `-quiz start [jour]` | Lance la manche maintenant (compte pour de vrai) |
| `-quiz test [jour]` | Manche de test de 3 questions, **points non comptés** |
| `-quiz surprise [jour] [test]` | Question surprise maintenant |
| `-quiz stop` | Interrompt la partie en cours |
| `-quiz auto on/off` | Manches et surprises automatiques |
| `-quiz export` | Classements en CSV |
| `-quiz final` | Publie le classement final |
| `-quiz reset confirmer` | Remet tous les scores à zéro (le groupe est conservé) |
| `-quiz desactiver` | Met l'événement en pause |
| `-duo dissoudre @x` | Dissout le duo d'un joueur |
| `-quiz admin @x` | Donne les droits admin du quiz à quelqu'un (`-quiz admin retirer @x`, `-quiz admins` pour la liste), sans toucher à la configuration |

## Mise en route

1. **Un numéro dédié au bot** (pas le numéro personnel de l'organisateur : WhatsApp peut bannir un numéro qui automatise).
2. Node.js 20.12 ou plus : `npm install`
3. Copier `.env.example` en `.env` et remplir `PAIRING_NUMBER` (numéro du bot, avec indicatif, sans +) et `PROPRIETAIRES`.
4. **Hébergement** : sans `DATABASE_URL`, la session WhatsApp et les scores sont dans les dossiers `auth/` et `data/`.
   Sur un hébergeur à disque éphémère (Render gratuit, Heroku…), ils seraient PERDUS à chaque redémarrage : renseigner `DATABASE_URL` (PostgreSQL).
   Ne lancer qu'UNE seule instance du bot.
5. `npm start` : un code de pairage s'affiche. Sur le téléphone du bot : WhatsApp → Appareils connectés → Lier avec le numéro de téléphone.
6. Ajouter le bot au groupe (il n'a pas besoin d'être admin), puis `-quiz activer` dans ce groupe.

## Avant le vrai début (à faire dans un groupe de test)

1. `-quiz activer`, `-quiz test 1` : le bot pose 3 questions ; répondre juste, répondre faux, laisser passer le temps.
2. `-quiz surprise test`, `-duo @ami` / `-duo oui`, `-classement`, `-score`, `-quiz export`.
3. `-quiz reset confirmer` pour tout remettre à zéro.
4. Dans le vrai groupe : `-quiz activer`, vérifier `-quiz statut`. La date de début se règle dans `data/event.json` (`debut`).

## Questions

Les banques sont dans `data/questions/*.txt`, une question par ligne :

```
Comment s'appelle le héros de One Piece ? => Luffy / Monkey D. Luffy
```

La 1re réponse est celle affichée quand personne ne trouve ; les suivantes sont des variantes acceptées. Majuscules, accents, ponctuation
et petites fautes de frappe sont tolérés (« Narutto » = « Naruto »), mais pas pour les nombres.
`npm run verifier` contrôle les fichiers ; `npm run relecture` génère `RELECTURE_QUESTIONS.md` pour relire toutes les questions et réponses.
**Les questions doivent être relues par quelqu'un qui connaît les anime et les Pokémon avant l'événement.**

## Réglages

Tout est dans `data/event.json` : date de début, heure de la manche, nombre de questions, durées (`secondesManche`, `secondesImprevue`), points par niveau, planning des questions
surprises, thème et niveau de chaque jour. `pointsATousManche` : `true` = tous les bons répondants d'une manche marquent, `false` = seul le plus rapide. Les heures sont en heure d'Abidjan (UTC) ; `decalageHeures` change le fuseau.
Les textes envoyés sont dans `src/textes.js`.

## Notes techniques

- Si le bot est hors ligne à l'heure de la manche, il la lance à son retour jusqu'à 3 h de retard (sinon elle est marquée manquée ; `-quiz start` la relance à la main).
- Une manche interrompue (`-quiz stop`, crash) ne redémarre pas toute seule : les points déjà gagnés sont conservés.
- Le journal de tous les points gagnés est dans l'état (`evenements`) en cas de contestation.
- Boutons Accepter/Refuser pour les duos : facultatifs (`BOUTONS=no` pour les couper) ; le texte `-duo oui` fonctionne toujours.
