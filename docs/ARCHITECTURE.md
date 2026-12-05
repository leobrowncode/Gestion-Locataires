# Architecture

Vue d'ensemble des points d'entrée, des modules Apps Script et des services Google / Documenso.
Détail fonctionnel : [`../CLAUDE.md`](../CLAUDE.md). Revue : [`REVIEW.md`](REVIEW.md).

## Graphe des dépendances

```mermaid
flowchart LR
  subgraph Entrees["Points d'entrée"]
    MENU["Menu du Sheet<br/>onOpen"]
    PANNEAU["Panneau latéral<br/>menuOuvrirPanneau"]
    WEB["Web app mobile<br/>doGet"]
    TRIG_A["Déclencheur mensuel<br/>triggerArchivageMensuel"]
    TRIG_S["Déclencheur horaire<br/>triggerSuiviSignatures"]
  end

  subgraph UI["Interfaces HTML"]
    MOBILE["Mobile.html"]
    CFORM["Compta_Form.html"]
    CCSV["Compta_CSV.html"]
    CAMORT["Compta_Amort.html"]
    STYLES["Styles.html<br/>tokens communs"]
  end

  subgraph GS["Modules Apps Script"]
    CODE["Code.gs<br/>bail, EDL, quittances,<br/>emails, archivage"]
    WEBAPP["WebApp.gs<br/>wrappers web*"]
    SIG["Signature.gs<br/>campagnes, suivi,<br/>archivage signé"]
    DOCU["Documenso.gs<br/>client HTTP"]
    COMPTA["Code_Compta.gs<br/>charges, imports, bilan"]
  end

  subgraph Google["Services Google"]
    SHEET[("Google Sheet<br/>Locataires, Chambres, Config,<br/>Templates, Journal Loyers,<br/>Suivi Loyers, SignatureRequests,<br/>Comptabilité, Bilan Charges")]
    DRIVE[("Drive<br/>LOCATAIRES/&lt;Nom&gt;/<br/>Quittances, Signature, OLD")]
    DOCS["Docs<br/>modèles et Docs de travail"]
    GMAIL["Gmail<br/>brouillons, envoi direct"]
    PROPS["Propriétés de script<br/>DOCUMENSO_API_TOKEN"]
  end

  API["API Documenso V2"]

  MENU --> CODE
  MENU --> SIG
  MENU --> COMPTA
  MENU --> PANNEAU
  PANNEAU --> MOBILE
  WEB --> MOBILE
  MOBILE -- google.script.run --> WEBAPP
  MOBILE -- google.script.run --> SIG
  COMPTA --> CFORM
  COMPTA --> CCSV
  COMPTA --> CAMORT
  CFORM -- google.script.run --> COMPTA
  CCSV -- google.script.run --> COMPTA
  CAMORT -- google.script.run --> COMPTA
  STYLES -. include .-> MOBILE
  STYLES -. include .-> CFORM
  STYLES -. include .-> CCSV
  STYLES -. include .-> CAMORT

  WEBAPP --> CODE
  SIG --> CODE
  SIG --> DOCU
  DOCU --> API
  DOCU --> PROPS
  TRIG_A --> CODE
  TRIG_S --> SIG

  CODE --> SHEET
  CODE --> DRIVE
  CODE --> DOCS
  CODE --> GMAIL
  SIG --> SHEET
  SIG --> DRIVE
  SIG --> DOCS
  COMPTA --> SHEET
  COMPTA --> DRIVE
```

## Cycle de vie d'un locataire

```mermaid
flowchart TD
  A["Candidat<br/>webDemandePiecesLibre"] --> B["Ligne dans Locataires"]
  B --> C["Bail + EDL<br/>generateLeaseDoc, generateEDL"]
  C --> D["Dossier de location<br/>createDossierLocationDraft"]
  D --> E["Signature bail + EDL d'entrée<br/>envoyerDemandeSignature"]
  E --> F["Attestation d'assurance<br/>createAttestationAssuranceDraft"]
  F --> G["Quittances mensuelles<br/>webEnvoyerQuittanceDirecte"]
  G --> H["Préavis : Date_Fin saisie<br/>createReponsePreavisDraft"]
  H --> I["Lien EDL à l'ami<br/>createEDLAmiDraft"]
  I --> J["Signature EDL de sortie"]
  J --> K["Dernière quittance proratisée"]
  K --> L["Case Actif décochée"]
  L --> M["Archivage vers OLD<br/>triggerArchivageMensuel"]
```

## Envoi en signature

```mermaid
sequenceDiagram
  participant U as Web app ou menu
  participant S as Signature.gs
  participant D as Documenso.gs
  participant API as Documenso
  U->>S: webPreparerSignature (sans effet de bord)
  S-->>U: récapitulatif + blocages
  U->>S: webEnvoyerSignature
  S->>S: verrou LockService, PDF non signés, SHA-256
  S->>S: externalId déterministe, contrôle de doublon
  S->>S: trace dans SignatureRequests
  S->>D: createEnvelope (brouillon)
  D->>API: POST /envelope/create
  S->>D: getEnvelope + validateDetectedFields
  S->>D: distributeEnvelope
  D-->>S: lien de signature du bailleur
  Note over S,API: le déclencheur horaire interroge ensuite les statuts<br/>et archive les PDF signés dans Drive
```
