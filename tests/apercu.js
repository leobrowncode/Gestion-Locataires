// =============================================================================
// Aperçu hors ligne des pages HTML (web app, panneau latéral, dialogues compta)
// =============================================================================
//
//   node tests/apercu.js   → écrit apercu/*.html, à ouvrir dans un navigateur
//
// Les balises de modèle Apps Script sont résolues comme le ferait HtmlService
// (include('Styles'), contexte) et google.script.run est remplacé par un
// simulateur qui répond avec des données fictives. Aucun appel réseau vers
// Google, aucune donnée réelle.
// =============================================================================

'use strict';

const fs = require('fs');
const path = require('path');

const RACINE = path.join(__dirname, '..');
const SORTIE = path.join(RACINE, 'apercu');

const PAGES = [
  { fichier: 'Mobile.html', contexte: 'webapp', nom: 'webapp.html' },
  { fichier: 'Mobile.html', contexte: 'panneau', nom: 'panneau.html' },
  { fichier: 'Compta_Form.html', contexte: 'dialogue', nom: 'compta-charge.html' },
  { fichier: 'Compta_CSV.html', contexte: 'dialogue', nom: 'compta-csv.html' },
  { fichier: 'Compta_Amort.html', contexte: 'dialogue', nom: 'compta-amortissement.html' }
];

// Exécuté dans la page : doit rester du JavaScript autonome.
function simulateur() {
  var LOCATAIRES = [
    { row: 2, nom: 'DUPONT Marie', chambre: 1, actif: true, email: 'marie@example.com',
      bail: true, edl: true, quittanceMois: true, eligibleSignature: true, dateFin: '' },
    { row: 3, nom: 'MARTIN Paul', chambre: 2, actif: true, email: 'paul@example.com',
      bail: true, edl: true, quittanceMois: false, eligibleSignature: true, dateFin: '31/01/2027' },
    { row: 4, nom: 'BERNARD Léa', chambre: 3, actif: false, email: 'lea@example.com',
      bail: false, edl: false, quittanceMois: false, eligibleSignature: true, dateFin: '' }
  ];
  function etatSignature(row) {
    var bailSigne = row === 2;
    return [
      { libelle: 'Bail', campaignType: 'BAIL', statut: bailSigne ? 'COMPLETED' : 'AWAITING_LOCATAIRE',
        statutLibelle: bailSigne ? 'Signé' : 'En attente du locataire', signatureRequestId: 'SR-1',
        envelopeId: 'envelope_demo1', bailleurSignedAt: '02/09/2026', locataireSignedAt: bailSigne ? '03/09/2026' : '',
        fichierSigneUrl: bailSigne ? '#' : '', erreur: '',
        actionPrincipale: bailSigne ? { cle: 'TELECHARGER', libelle: 'Télécharger' }
                                    : { cle: 'ACTUALISER', libelle: 'En attente du locataire, actualiser' },
        actions: bailSigne ? [] : ['ANNULER'] },
      { libelle: 'État des lieux d\'entrée', campaignType: 'EDL_ENTREE', statut: 'NON_ENVOYE',
        statutLibelle: 'Non envoyé', signatureRequestId: '', envelopeId: '', erreur: '',
        actionPrincipale: { cle: 'ENVOYER', libelle: 'Envoyer en signature' }, actions: [] },
      { libelle: 'État des lieux de sortie', campaignType: 'EDL_SORTIE', statut: 'NON_ENVOYE',
        statutLibelle: 'Non envoyé', signatureRequestId: '', envelopeId: '', erreur: '',
        actionPrincipale: { cle: 'ENVOYER', libelle: 'Envoyer en signature' }, actions: [] }
    ];
  }
  var CSV_APERCU = [
    ['Date', 'Libellé', 'Débit', 'Crédit'],
    ['05/11/2026', 'PRLV EDF', '-62,40', ''],
    ['08/11/2026', 'VIR LOYER', '', '560,00']
  ];
  var REPONSES = {
    webGetTenants: function() { return LOCATAIRES; },
    webGetMeta: function() {
      return { bailleur: 'Bailleur', moisDefaut: 12, anneeDefaut: 2026,
               moisCibleLabel: 'Décembre 2026', moisCibleSuivant: false };
    },
    webGetSignatureMeta: function() { return { tokenConfigure: true, triggerInstalle: false, dryRunGlobal: false }; },
    webGetSignatureEtat: etatSignature,
    webGetLigneActive: function() { return 3; },
    webPreparerSignature: function(row) {
      var t = LOCATAIRES.filter(function(x) { return x.row === row; })[0];
      return { ok: true, avertissements: [], recap: {
        campagneLibelle: 'Bail + état des lieux d\'entrée', logement: 'Chambre ' + t.chambre,
        locataire: t.nom, locataireEmail: t.email, bailleur: 'Bailleur', bailleurEmail: 'bailleur@example.com',
        documents: ['Bail', 'État des lieux d\'entrée'], enveloppeUnique: true, etatDesLieuxType: 'Entrée',
        ordre: 'Bailleur puis locataire', emplacementDrive: 'LOCATAIRES/' + t.nom + '/Signature',
        demandeExistante: null, dryRun: false } };
    },
    getComptaFormData: function() {
      return { categories: ['Électricité', 'Copropriété', 'Travaux', 'Frais divers'],
               chambres: ['', '1', '2', '3', 'Commun'], today: '2026-12-05' };
    },
    autoCategorie: function() { return 'Électricité'; },
    getCategoriesList: function() { return ['Électricité', 'Copropriété', 'Travaux', 'Frais divers']; },
    previewCSV: function() { return CSV_APERCU; },
    previewAmortissement: function() {
      return [['Échéance', 'Capital', 'Intérêts', 'Assurance'], ['05/01/2026', '512,10', '187,90', '12,00']];
    },
    parseCSVBanque: function() {
      return { dupeCount: 1, creditCount: 2, pretCount: 1, sens: 'signe', rows: [
        { date: '05/11/2026', dateISO: '2026-11-05', description: 'PRLV EDF', montant: 62.4, categorie: 'Électricité', isDupe: false },
        { date: '12/11/2026', dateISO: '2026-11-12', description: 'LEROY MERLIN <b>test</b>', montant: 89.9, categorie: 'Travaux', isDupe: true }
      ] };
    },
    parseAmortissementCSV: function() {
      return { futureCount: 3, dupeCount: 0, rows: [
        { date: '05/01/2026', dateISO: '2026-01-05', moisAnnee: '01/2026', description: 'Intérêts crédit 01/2026', interets: 187.9, isDupe: false },
        { date: '05/02/2026', dateISO: '2026-02-05', moisAnnee: '02/2026', description: 'Intérêts crédit 02/2026', interets: 186.2, isDupe: false }
      ] };
    }
  };
  function appel(nom, args, ok, ko) {
    setTimeout(function() {
      try {
        var f = REPONSES[nom];
        var res = f ? f.apply(null, args) : { ok: true, message: 'Simulé : ' + nom + '(' + args.join(', ') + ')' };
        if (ok) ok(res);
      } catch (e) { if (ko) ko(e); }
    }, 250);
  }
  function chaine(ok, ko) {
    return new Proxy({}, {
      get: function(_, nom) {
        if (nom === 'withSuccessHandler') return function(f) { return chaine(f, ko); };
        if (nom === 'withFailureHandler') return function(f) { return chaine(ok, f); };
        return function() { appel(nom, [].slice.call(arguments), ok, ko); };
      }
    });
  }
  window.google = { script: { run: chaine(null, null), host: { close: function() {} } } };
  window.confirm = function() { return true; };
}

function construire(page) {
  const styles = fs.readFileSync(path.join(RACINE, 'Styles.html'), 'utf8');
  let html = fs.readFileSync(path.join(RACINE, page.fichier), 'utf8')
    .replace("<?!= include('Styles') ?>", styles)
    .replace(/<\?=\s*contexte\s*\?>/g, page.contexte);
  if (/<\?/.test(html)) throw new Error(page.fichier + ' : balise de modèle non résolue');
  return html.replace('<head>', '<head>\n<script>(' + simulateur.toString() + ')();</script>');
}

fs.mkdirSync(SORTIE, { recursive: true });
PAGES.forEach((page) => {
  fs.writeFileSync(path.join(SORTIE, page.nom), construire(page));
  console.log('  ✓ apercu/' + page.nom);
});
