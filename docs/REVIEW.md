# Revue du projet Gestion Locataires

Revue complète du code Apps Script (décembre 2026) : `Code.gs`, `Code_Compta.gs`, `WebApp.gs`,
`Documenso.gs`, `Signature.gs`, `Mobile.html`, les trois dialogues `Compta_*.html`, les tests
hors ligne et la documentation. Contexte d'usage : colocation meublée de 3 chambres en LMNP, avec
des rotations de locataires fréquentes.

Les références `fichier:ligne` pointent vers l'état du code **avant** la refonte de l'interface
livrée dans la même PR. Graphe des dépendances : [`ARCHITECTURE.md`](ARCHITECTURE.md).

---

## 1. Synthèse

Le projet est sain et plus mûr que la moyenne des scripts Apps Script : séparation transport /
métier pour Documenso, idempotence sérieuse de la signature (verrou, identifiant externe
déterministe, trace avant appel réseau), aucun secret dans le dépôt, 95 tests hors ligne qui
chargent le vrai code (118 après cette PR). Les points faibles se concentraient sur trois zones,
toutes traitées par cette PR :

1. **Le suivi des loyers est indexé par chambre, pas par locataire.** C'est le défaut le plus
   gênant avec des rotations fréquentes (cf. §4.1).
2. **L'import bancaire de la compta peut fausser le bilan fiscal** (crédits comptés comme
   charges, mensualités de prêt classées en intérêts) (cf. §4.3).
3. **L'interface a grandi par empilement** : menu plat de 25 entrées, web app chargée de textes
   explicatifs, styles différents entre la web app et les dialogues compta (cf. §6).

### Top 5 des problèmes

| # | Problème | Gravité | Où |
|---|---|---|---|
| 1 | Rotation dans le mois : la quittance du nouveau locataire écrase le loyer proratisé du sortant dans `Suivi Loyers`, et la web app affiche la quittance du nouveau comme « déjà envoyée » | Haute (corrigé dans cette PR, §4.1) | `Code.gs:800`, `WebApp.gs:123` |
| 2 | Import CSV bancaire : les crédits (loyers reçus) sont importés comme charges (`Math.abs`), et les mots-clés `lcl`, `boursorama`, `echeance pret`… classent la mensualité entière (capital compris) en « Intérêts d'emprunt », en doublon avec l'import du tableau d'amortissement | Haute, fiscal (corrigé dans cette PR, §4.3) | `Code_Compta.gs:310`, `Code_Compta.gs:33` |
| 3 | « Quittance 1 clic » sans verrou : deux appuis rapprochés (ou deux appareils) envoient deux emails au locataire | Moyenne (corrigé dans cette PR) | `WebApp.gs:498` |
| 4 | Le lien « Signer maintenant » du bailleur (lien porteur, qui permet de signer à sa place) est stocké en clair dans l'onglet `SignatureRequests`, et la web app autorise l'affichage dans n'importe quel cadre (`ALLOWALL`) | Moyenne, sécurité (corrigé dans cette PR, §5.1 et §5.2) | `Signature.gs:1602`, `WebApp.gs:29` |
| 5 | Injection HTML dans l'aperçu d'import CSV : le libellé bancaire est inséré via `innerHTML` | Basse (corrigé dans cette PR) | `Compta_CSV.html:444` |

---

## 2. Architecture

Projet Apps Script **lié au Google Sheet** (container-bound), V8, fuseau `Europe/Paris`. Aucune
infrastructure externe hormis Documenso.

| Couche | Fichiers | Rôle |
|---|---|---|
| Points d'entrée | `onOpen` (`Code.gs`), `doGet` (`WebApp.gs`), deux déclencheurs horaires | Menu du Sheet, web app mobile, tâches planifiées |
| Interfaces HTML | `Mobile.html`, `Compta_Form.html`, `Compta_CSV.html`, `Compta_Amort.html` | Web app (PWA) et dialogues modaux compta |
| Métier locatif | `Code.gs` | Bail, EDL, quittances, attestation, emails, suivi des loyers, archivage |
| Signature | `Signature.gs` + `Documenso.gs` | Campagnes, marqueurs, idempotence, suivi, archivage des PDF signés ; client HTTP pur |
| Compta | `Code_Compta.gs` | Saisie des charges, imports CSV, bilan |
| Données | Onglets `Locataires`, `Chambres`, `Config`, `Templates`, `Journal Loyers`, `Suivi Loyers`, `SignatureRequests`, `Comptabilité`, `Bilan Charges` | Le Sheet est la seule source de vérité |
| Stockage | Drive : `LOCATAIRES/<Nom>/`, `Quittances/`, `Signature/`, `_Justificatifs/`, `OLD/` | PDF générés et archivés |

Points forts :

- `Documenso.gs` ne contient aucune logique métier ; erreurs typées (`DocumensoError`) avec
  `safeToRetry` ; masquage des emails et expurgation des tokens dans tous les messages.
- La signature trace la campagne dans le Sheet **avant** tout appel réseau, valide les champs
  détectés avant distribution, et ne passe `COMPLETED` qu'après archivage complet.
- Le rattachement campagne ↔ locataire ne dépend jamais du numéro de ligne (`signatureDossierId`).
- Les tests (`npm test`) chargent les vrais `.gs` dans un contexte `vm` ; `npm run lint` refuse un
  token `api_…` versionné.

---

## 3. Fonctionnalités réelles (constatées dans le code)

| Domaine | Fonctionnalité | Entrée menu | Web app |
|---|---|:---:|:---:|
| Entrée | Demande des pièces (brouillon Gmail), y compris pour un candidat sans ligne | ✓ | ✓ |
| Entrée | Génération bail / EDL / les deux (Doc de travail conservé + PDF) | ✓ | ✓ |
| Entrée | Envoi du dossier de location (bail, EDL, documents communs en PJ, brouillon) | ✓ | ✓ |
| Entrée | Attestation d'assurance (PDF + brouillon) | ✓ | ✓ |
| Signature | 4 campagnes Documenso, récapitulatif, mode test, suivi horaire, annulation | ✓ | ✓ |
| Loyers | Quittance d'un mois (brouillon), quittances groupées, quittance 1 clic (envoi direct) | ✓ | ✓ |
| Loyers | Premier / dernier loyer proratisés automatiquement | ✓ | ✓ |
| Loyers | Réparation de l'onglet `Suivi Loyers` | ✓ | - |
| Loyers | Migration de l'historique vers `Journal Loyers` (ajouté dans cette PR) | ✓ | - |
| Sortie | Réponse au préavis (brouillon) | ✓ | - (ajouté dans cette PR) |
| Sortie | Lien de l'EDL à l'ami (brouillon) | ✓ | - (ajouté dans cette PR) |
| Sortie | Archivage des dossiers inactifs vers `OLD` (menu + déclencheur mensuel) | ✓ | - |
| Compta | Saisie d'une charge + justificatif, import CSV, import tableau d'amortissement, bilan | ✓ | - |

---

## 4. Bugs et risques métier

### 4.1 Suivi des loyers indexé par chambre (haute)

`addSuiviLoyer` (`Code.gs:800`) écrit le montant dans la colonne `Chambre N` du mois. Lors d'une
rotation dans le mois (sortie le 12, entrée le 15), la quittance du second locataire **écrase** le
dernier loyer proratisé du premier. Symétriquement, `webGetTenants` (`WebApp.gs:123`) déduit
« quittance déjà envoyée » de la seule présence d'un montant dans la colonne de la chambre : le
nouveau locataire apparaît comme déjà quittancé, et son bouton passe en gris.

Corrigé dans cette PR :

- nouvel onglet **`Journal Loyers`**, source de vérité : une ligne par quittance (mois, chambre,
  locataire, `dossierId`, montant, source, date). Une quittance renvoyée au même locataire met à
  jour sa ligne ; celle d'un autre locataire de la même chambre s'ajoute ;
- `Suivi Loyers` garde sa forme (mois × chambre + Total) : chaque cellule touchée est recalculée
  comme la **somme** des lignes du journal. Sortie le 12 et entrée le 15 donnent deux lignes au
  journal et une cellule égale à la somme des deux loyers proratisés ;
- « déjà envoyée » (badge de la web app et garde de la quittance 1 clic) se calcule **par
  locataire** (`quittanceEnregistreePourLocataire`, comparaison par `dossierId`) ;
- migration sans perte (`migrerSuiviLoyers`, idempotente) : l'historique de `Suivi Loyers` est
  copié dans le journal, automatiquement à la première quittance ou via Réglages ▸ « Migrer les
  données ». Un montant n'est rattaché à un locataire que si la chambre n'avait qu'un occupant
  ce mois-là ; sinon il reste sans locataire, est listé dans le compte rendu et compte comme
  « déjà envoyée » pour tous les occupants de la chambre (mieux vaut « Renvoyer » qu'un doublon).
  `Suivi Loyers` n'est jamais modifié par la migration.

Limite connue : un renvoi forcé sur un mois historique non attribué ajoute une ligne au lieu de
remplacer l'ancienne. Compléter la colonne `Locataire` du journal pour ces lignes l'évite.

### 4.2 Quittance 1 clic sans verrou (moyenne)

`webEnvoyerQuittanceDirecte` (`WebApp.gs:498`) génère, enregistre et **envoie** sans
`LockService`. Le contrôle « déjà envoyée » lit `Suivi Loyers` avant l'écriture : deux appels
simultanés passent tous les deux. La signature, elle, est protégée par `signatureAcquerirVerrou`.

Corrigé dans cette PR : `webEnvoyerQuittanceDirecte` prend désormais le verrou de script (30 s)
et délègue à `envoyerQuittanceDirecteSousVerrou` ; un second appel concurrent est refusé avec un
message explicite (test « quittance 1 clic : un envoi en cours bloque le second »).

Autres écarts sur le même flux :

- le menu propose par défaut le **mois en cours**, la web app le **mois cible** (bascule au mois
  suivant à partir du 25, `JOUR_BASCULE_MOIS_SUIVANT`). Une quittance générée le 27 depuis le menu
  porte sur un autre mois que depuis la web app ;
- le message d'erreur de `webEnvoyerQuittanceDirecte` parlait de « mois en cours » alors qu'il
  s'agit du mois cible (libellé corrigé dans cette PR) ;
- `{{Date_Paiement}}` vaut la **date de génération** (`Code.gs:743`), pas la date réelle du
  virement.

### 4.3 Import bancaire et fiscalité (haute)

- `parseCSVBanque` applique `Math.abs` au montant (`Code_Compta.gs:310`) : les **crédits** (loyers
  encaissés, remboursements) deviennent des charges si l'utilisateur ne les décoche pas.
- `MOTS_CLES_CATEGORIE` (`Code_Compta.gs:33`) rattache à « Intérêts d'emprunt » les noms de banques
  (`lcl`, `boursorama`, `credit agricole`…) et les libellés `echeance pret` / `mensualite pret`.
  La mensualité entière (capital + intérêts + assurance) est alors comptée comme charge
  déductible, **en plus** des intérêts importés par le tableau d'amortissement. En LMNP, seule la
  part intérêts est déductible.
- La correspondance par sous-chaîne est fragile : `free` (Internet) attrape aussi « freelance »,
  un nom de banque attrape n'importe quel virement émis par cette banque.
- `Compta_Amort.html` acceptait `.xls` / `.xlsx` mais lisait le fichier comme du texte : un classeur
  Excel produisait un aperçu illisible. Le sélecteur n'accepte plus que `.csv` / `.txt` (cette PR).
- `genererBilan` exclut silencieusement les catégories absentes de `CATEGORIES_CHARGES_LIST` (une
  catégorie saisie à la main disparaît du bilan), et produit un tableau mensuel pour **chaque**
  année, contrairement à ce que décrit `CLAUDE.md`.

Corrigé dans cette PR (crédits et mensualités) :

- `parseCSVBanque` lit le **sens** des montants (réglage « Sens » de l'étape 2 : automatique,
  montant signé, colonne des débits). En montant signé, les crédits sont ignorés ; la détection
  automatique choisit ce mode dès qu'un montant négatif apparaît. Le nombre de crédits écartés est
  affiché ;
- les **mensualités de prêt** (échéance, mensualité, remboursement de prêt ou de crédit) sont
  écartées de l'import et comptées à part. Plus aucun mot-clé ne mène à « Intérêts d'emprunt »
  (noms de banque retirés) ;
- la catégorie « Intérêts d'emprunt » est **réservée au tableau d'amortissement** :
  `importerLignesCSV` la refuse et l'aperçu CSV ne la propose plus ;
- Comptabilité ▸ « Vérifier les intérêts d'emprunt » liste, sans rien modifier, les lignes
  d'intérêts déjà saisies hors tableau d'amortissement et les mois en double, pour nettoyer
  l'existant à la main.

Restent ouverts : la fragilité des sous-chaînes (`free`), et `genererBilan` (catégories hors
liste, tableau mensuel par année).

### 4.4 Autres bugs constatés

- **Prénom** : `buildReplacements` prend le **dernier** mot de `Locataire_Nom`
  (`Code.gs:316`), alors que la doc annonce « tout ce qui suit le 1er mot ». `DUPONT Marie Claire`
  donne `Claire`.
- **Signature de la quittance** : `insertSignatureImage` vide tout le paragraphe qui contient
  `(Signature)` (`Code.gs:779`), texte voisin compris.
- **Quittances groupées** : `getSelectedTenantsData` (`Code.gs:147`) ne lit que la première plage
  d'une sélection multiple (Ctrl+clic) et fait une lecture Sheet par ligne.
- **Régénération** : régénérer un bail ou un EDL crée un nouveau Doc et un nouveau PDF sans mettre
  les anciens à la corbeille ; les doublons s'accumulent dans le dossier Drive du locataire.
- **Emails** : `replaceEmailPlaceholders` injecte les valeurs du Sheet dans un corps HTML sans
  échappement. Sans gravité tant que seul le bailleur remplit le Sheet, mais un `<` dans une
  adresse casse la mise en page.
- **Documents communs** : `getFolderAttachments` joint **tous** les fichiers du dossier, sans
  filtre de type ni de taille ; un fichier volumineux ajouté par erreur fait échouer le brouillon
  (limite Gmail 25 Mo).

---

## 5. Sécurité, secrets, quotas, déclencheurs

### 5.1 Secrets

- Aucun secret dans le dépôt : le token Documenso est lu dans les propriétés de script, jamais
  journalisé, expurgé des messages d'erreur. `npm run lint` le vérifie.
- Aucun identifiant Drive, adresse ou identité réelle dans le code ou la documentation.
- **Risque (corrigé dans cette PR)** : `bailleurSigningUrl` (lien de signature du bailleur)
  était écrit en clair dans `SignatureRequests` (`Signature.gs:1602`). Toute personne avec qui le
  Sheet est partagé pouvait signer à la place du bailleur. Le lien n'est plus stocké nulle part :
  `webGetSigningUrlBailleur` le relit chez Documenso (`getSigningLinks`) à chaque clic sur
  « Signer maintenant ». La colonne reste en place (colonnes positionnelles) mais vide ;
  `purgerLiensSignatureStockes` efface les anciennes valeurs à chaque actualisation des statuts
  et via Réglages ▸ « Migrer les données ». Les anciennes valeurs restent visibles dans
  l'historique des versions du Sheet : annuler et renvoyer une campagne en attente du bailleur
  si le Sheet a été partagé.

### 5.2 Web app

- `doGet` posait `XFrameOptionsMode.ALLOWALL` (`WebApp.gs:29`) : la page pouvait être affichée
  dans un cadre d'un autre site (clickjacking). Retiré dans cette PR : la web app s'ouvre
  directement (navigateur ou raccourci d'écran d'accueil), sans iframe tierce.
- Les wrappers `web*` font confiance au numéro de ligne envoyé par le client : correct tant que
  l'accès reste « Moi uniquement ».

### 5.3 Quotas et performances

- **Suivi horaire des signatures** : `actualiserStatutsSignature` appelle
  `nettoyerPdfsDejaSignes` sur **toutes** les campagnes `COMPLETED` à chaque passage
  (`Signature.gs:1813`). Le nombre d'appels Drive croît avec l'historique, 24 fois par jour, alors
  que le nettoyage n'est utile qu'une fois par campagne. Piste : marquer la campagne comme nettoyée.
- `lireDemandesSignature` passe par `getOrCreateSignatureSheet` : une simple lecture (actualiser,
  état d'un locataire) crée l'onglet s'il n'existe pas.
- `importerLignesCSV` et l'import d'amortissement écrivent ligne par ligne (`appendRow` en
  boucle) : lent au-delà de quelques centaines de lignes, risque de dépasser les 6 minutes
  d'exécution. Piste : un seul `setValues`.
- `documensoBuildMultipart` recopie les PDF octet par octet en JavaScript : acceptable pour des
  baux de quelques centaines de Ko, lent au-delà.
- Quota Documenso (plan gratuit) : une enveloppe bail + EDL compte pour un seul document, ce qui
  est déjà optimisé.

### 5.4 Déclencheurs

| Fonction | Fréquence | Installation | Remarque |
|---|---|---|---|
| `triggerArchivageMensuel` | le 1er du mois vers 6 h | `installerTriggerArchivage` | Idempotent |
| `triggerSuiviSignatures` | toutes les heures | `installerTriggerSignatures` | Coût croissant (cf. §5.3) |

Les deux installeurs n'étaient accessibles que depuis l'éditeur Apps Script. La refonte du menu
les expose dans « Réglages » (sans changer leur nom ni leur comportement idempotent).

---

## 6. Code mort, dupliqué ou désynchronisé

### 6.1 Code mort ou non câblé

- `webSetActif` et `webReparerSuiviLoyers` (`WebApp.gs:469`, `WebApp.gs:434`) : plus appelés
  par l'interface. Conservés volontairement (documentés), à supprimer si personne ne les utilise.
- `statutValueIsActif` (`WebApp.gs:209`) duplique `isTenantActif` sur une valeur brute.

### 6.2 Duplications

- **Flux de quittance** répété quatre fois : `menuGenererQuittance`,
  `menuGenererQuittancesGroupees`, `webGenererQuittance`, `webEnvoyerQuittanceDirecte` (détection
  du prorata, génération, suivi, email). Un correctif doit être porté quatre fois. Piste : une
  fonction `quittancerLocataire(tenant, mois, annee, mode)`.
- **Lecture d'une ligne locataire** répétée quatre fois : `getTenantData`, `getTenantByRow`,
  `getSelectedTenantsData`, boucle d'`archiverDossiersInactifs`.
- **Saisie du mois** dupliquée entre `menuGenererQuittance` et `menuGenererQuittancesGroupees`.
- **Réponse au préavis** construite directement dans `menuRepondrePreavis` : impossible à
  réutiliser depuis la web app. Extraite dans `createReponsePreavisDraft` par cette PR.
- **Styles** : chaque dialogue compta embarquait sa propre feuille CSS (police `Google Sans`,
  palette bleue), différente de la web app. Factorisé dans `Styles.html` par cette PR.

### 6.3 Documentation désynchronisée

- `CLAUDE.md` §5.5ter décrivait 4 cartes dans la web app ; le code en avait 3 (la quittance
  « autre mois » était repliée dans la première).
- `CLAUDE.md` §3.7 décrivait un bilan mensuel sur l'année la plus récente seulement.
- `CLAUDE.md` §4.2 : règle d'extraction du prénom (cf. §4.4).

---

## 7. UX

- **Menu plat de 25 entrées** mêlant actions mensuelles (quittance), actions d'entrée, de sortie,
  de compta et de maintenance (réparer le suivi), sans regroupement. Les actions rares (réparer,
  archiver) sont au même niveau que la quittance.
- **Web app** : un paragraphe d'aide sous presque chaque titre et bouton ; trois sélecteurs de
  locataire indépendants ; les actions de fin de location (préavis, EDL ami) absentes alors que
  les rotations sont fréquentes ; aucune section ne s'adapte à l'état du locataire.
- **Dialogues compta** : encadrés d'explication permanents, emojis décoratifs, styles
  incohérents avec la web app.
- **Messages serveur** : beaucoup commencent par un emoji (`✅`, `⚠️`) ; ils sont conservés tels
  quels par cette PR (les tests et les menus s'appuient dessus).

La refonte livrée dans la PR traite ce paragraphe (cf. description de la PR et `CLAUDE.md` §2.2
et §5.5ter).

---

## 8. Priorités recommandées

| Priorité | Action | Effort |
|---|---|---|
| P1 | ~~Suivi des loyers par quittance (locataire + chambre + mois)~~ (fait dans cette PR) | `Journal Loyers`, `addSuiviLoyer`, `webGetTenants`, `migrerSuiviLoyers` |
| P1 | ~~Import CSV : ignorer les crédits et les mensualités de prêt~~ (fait dans cette PR) | `parseCSVBanque`, `MOTS_CLES_CATEGORIE`, aperçu |
| P2 | ~~Verrou `LockService` sur la quittance 1 clic~~ (fait dans cette PR) | `webEnvoyerQuittanceDirecte` |
| P2 | ~~Ne plus stocker `bailleurSigningUrl` dans le Sheet, retirer `ALLOWALL`~~ (fait dans cette PR) | `Signature.gs`, `WebApp.gs` |
| P2 | Factoriser le flux de quittance (4 copies) | `Code.gs`, `WebApp.gs` |
| P3 | Nettoyage des PDF non signés une seule fois par campagne | `nettoyerPdfsDejaSignes` |
| P3 | Écritures par lot dans les imports compta | `importerLignesCSV`, `importerInteretsCredit` |
| P3 | Corbeille des anciens Doc / PDF à la régénération | `generateLeaseDoc`, `generateEDL` |
| P3 | Aligner mois par défaut menu / web app, prénom, image de signature | `Code.gs` |
