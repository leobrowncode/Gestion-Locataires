# 🏠 Gestion Locataires

Automatisation complète de la **gestion locative meublée (LMNP)** d'une colocation, avec pour seule
infrastructure un **Google Sheet** et **Google Apps Script**. Aucun serveur, aucune base de données :
le Sheet est la source de vérité, Drive stocke les documents, Gmail envoie les emails.

Le système couvre le cycle de vie complet d'un locataire — demande des pièces justificatives,
génération du bail et de l'état des lieux, envoi du dossier, quittances mensuelles, réponse au
préavis, archivage — plus un module de comptabilité des charges.

> Ce dépôt ne contient **que du code et de la documentation**. Les identités, adresses et
> identifiants Drive vivent dans l'onglet `Config` du Sheet, jamais dans le repo.

---

## Fichiers

| Fichier | Rôle |
|---|---|
| `Code.gs` | Module principal : menu, bail, état des lieux, quittances, attestation d'assurance, emails, suivi des loyers, archivage Drive |
| `Code_Compta.gs` | Comptabilité : saisie des charges, import CSV bancaire, import d'un tableau d'amortissement, bilan |
| `Documenso.gs` | Client de l'API Documenso V2 (signature électronique) — couche HTTP dédiée |
| `Signature.gs` | Signature électronique : campagnes bail / EDL entrée / EDL sortie, marqueurs, suivi, archivage des documents signés |
| `WebApp.gs` | Back-end de la web app mobile (point d'entrée `doGet`, wrappers `web*`) |
| `Mobile.html` | Interface mobile installable sur l'écran d'accueil (PWA), réutilisée comme panneau latéral du Sheet |
| `Styles.html` | Feuille de style commune (IBM Plex, boutons, champs, info-bulles), incluse par toutes les pages HTML |
| `Compta_Form.html` | Dialogue « Ajouter une charge » |
| `Compta_CSV.html` | Dialogue d'import d'un relevé bancaire CSV |
| `Compta_Amort.html` | Dialogue d'import d'un tableau d'amortissement de prêt |

## Onglets du Google Sheet

| Onglet | Contenu |
|---|---|
| `Locataires` | Une ligne par locataire (identité, chambre, dates, compteurs, IDs des PDF générés) |
| `Chambres` | Une ligne par chambre : surface, loyer HC, charges, loyer CC, caution, inventaire du mobilier |
| `Config` | Paires clé/valeur : identité du bailleur, adresse du bien, IDs des templates et dossiers Drive |
| `Templates` | Emails (objet + corps HTML) avec placeholders `{{Variable}}` |
| `Journal Loyers` | Une ligne par quittance (mois, chambre, locataire, montant) : source de vérité, alimentée à chaque quittance |
| `Suivi Loyers` | Vue mensuelle, un mois par ligne, une colonne par chambre (somme du journal) |
| `SignatureRequests` | Campagnes de signature : type, statut, identifiants Documenso, empreintes des PDF, fichiers signés |
| `Comptabilité` | Charges : date, catégorie, description, montant, chambre, justificatif |
| `Bilan Charges` | Synthèse recalculée à la demande : total annuel par catégorie + tableau mois × catégorie |

Les quatre derniers onglets sont créés automatiquement à la première utilisation.

## Installation

1. **Projet Apps Script** — dans le Google Sheet : *Extensions ▸ Apps Script*, puis créer un fichier
   par entrée du tableau ci-dessus (`.gs` en fichiers Script, `.html` en fichiers HTML, avec
   exactement les mêmes noms : `Mobile`, `Styles`, `Compta_Form`, `Compta_CSV`, `Compta_Amort`).
   Ou, plus simple : `clasp push` depuis ce dépôt (`.claspignore` liste les fichiers envoyés).
2. **Onglet `Config`** — renseigner les clés attendues (identité du bailleur, caractéristiques du
   logement, IDs Drive des templates et dossiers). Liste complète dans
   [`CLAUDE.md` §3.3](CLAUDE.md).
3. **Templates Google Docs** — créer les modèles de bail, état des lieux, quittance et attestation
   d'assurance, avec des placeholders `{{Nom_Variable}}` ; coller leurs IDs dans `Config`.
4. **Onglet `Templates`** — créer les templates d'emails. Corps HTML prêts à l'emploi dans
   [`docs/configuration-sheet.md`](docs/configuration-sheet.md).
5. **Menu** : recharger le Sheet, le menu `Gestion Locataire` apparaît. Les actions sont rangées
   par usage (Quittances et loyers, Locataires et rotations, Documents bail et EDL, Comptabilité,
   Réglages) ; « Panneau locataire » ouvre la web app dans un panneau latéral, calée sur la ligne
   sélectionnée.
6. **Web app** (optionnel) — *Déployer ▸ Nouveau déploiement ▸ Application Web*, exécuter en tant
   que soi-même, accès « Moi uniquement ». Ouvrir l'URL sur mobile et l'ajouter à l'écran d'accueil.
7. **Déclencheurs** (optionnel) : menu *Réglages ▸ Installer les déclencheurs automatiques*
   (archivage mensuel vers `LOCATAIRES/OLD` et suivi horaire des signatures). Équivaut à exécuter
   `installerTriggerArchivage` et `installerTriggerSignatures` depuis l'éditeur.
   Après une mise à jour depuis une version antérieure : *Réglages ▸ Migrer les données* (une
   fois, relançable sans risque) copie l'historique de `Suivi Loyers` dans `Journal Loyers` et
   efface les liens de signature stockés.
8. **Signature électronique** (optionnel) — token Documenso dans les propriétés de script,
   marqueurs internes (`[[SIGNATURE_BAILLEUR_BAIL]]`, `[[DATE_LOCATAIRE_SORTIE]]`…) à ajouter dans
   les cellules de signature des modèles de bail et d'EDL, puis exécuter une fois
   `installerTriggerSignatures` (ou le menu Réglages). Procédure détaillée : [`docs/documenso.md`](docs/documenso.md).

## Workflows

**Nouveau locataire** — demander les pièces justificatives ▸ générer bail + état des lieux ▸ envoyer
le dossier de location (bail, EDL et documents communs en pièces jointes) ▸ **envoyer en signature
électronique** ▸ envoyer l'attestation d'assurance. Tous les emails à fort enjeu partent en
**brouillon Gmail**, jamais en envoi direct.

**Signature électronique** — quatre campagnes : bail, état des lieux d'**entrée**, état des lieux de
**sortie**, ou bail + EDL d'entrée dans **une seule enveloppe Documenso**. Le **bailleur signe
d'abord**, le locataire ensuite ; un bouton « Signer maintenant » ouvre la page de signature du
bailleur (le système ne signe jamais à sa place). Récapitulatif complet puis confirmation explicite ;
un mode test génère les PDF sans rien envoyer. L'état des lieux garde **un seul Google Doc de
travail** pour l'entrée et la sortie — le PDF d'entrée signé n'est jamais écrasé, celui de sortie est
un nouveau fichier. Le suivi tourne chaque heure : dès qu'une enveloppe est signée, les PDF signés,
le certificat et la piste d'audit sont archivés dans le dossier Drive du locataire.

**Chaque mois** — à réception du virement, un bouton par colocataire dans la web app génère la
quittance, l'enregistre dans `Journal Loyers` (et la vue `Suivi Loyers`) et l'envoie. Le premier loyer (entrée en cours de mois)
et le dernier (mois de sortie) sont proratisés automatiquement.

**Fin de location** — saisir `Date_Fin` ▸ répondre au préavis (consignes de ménage, dernier loyer,
restitution du dépôt) ▸ envoyer à la personne qui fait l'état des lieux le lien du Google Doc, qu'elle
complète directement ▸ envoyer l'EDL de sortie en
signature ▸ générer la dernière quittance ▸ décocher `Actif` ▸ le dossier Drive est archivé au prochain passage du trigger.

## Documentation

- [`CLAUDE.md`](CLAUDE.md) — référence technique : structure des onglets, variables des templates,
  logique métier, helpers, pièges connus.
- [`docs/configuration-sheet.md`](docs/configuration-sheet.md) — configuration du Sheet : formule du
  dernier loyer, clés `Config`, corps HTML des templates d'emails, workflow de fin de location.
- [`docs/documenso.md`](docs/documenso.md) — signature électronique : compte et token Documenso,
  migration des modèles Google Docs, convention `r1`/`r2`, mode test, envoi, suivi, annulation,
  archivage, quota du plan gratuit.

## Tests

Aucune dépendance : les tests chargent les vrais fichiers `.gs` dans un contexte `vm` avec des
stubs Apps Script en mémoire. L'API Documenso est mockée — **aucun test ne peut déclencher une
vraie demande de signature**.

```bash
npm test      # contrôle de syntaxe + tests unitaires
npm run lint  # syntaxe .gs et JS des .html, recherche de secrets versionnés
npm run check # les deux
npm run apercu # pages HTML hors ligne dans apercu/, données fictives
```
