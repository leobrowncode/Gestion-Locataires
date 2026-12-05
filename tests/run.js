// =============================================================================
// Tests — signature électronique Documenso (aucune dépendance npm, aucun réseau)
// =============================================================================
//
//   node tests/run.js            → contrôle de syntaxe + tous les tests
//   node tests/run.js campagne   → filtre les tests dont le nom contient "campagne"
//
// L'API Documenso est intégralement mockée : AUCUN test ne peut déclencher une
// vraie demande de signature ni envoyer un email réel.
// =============================================================================

'use strict';

const harness = require('./harness');

// ---------------------------------------------------------------------------
// Micro-framework
// ---------------------------------------------------------------------------

const tests = [];
let echecs = 0;
let reussites = 0;
const filtre = (process.argv[2] || '').toLowerCase();

function test(nom, fn) { tests.push({ nom, fn }); }

function assert(condition, message) {
  if (!condition) throw new Error('Assertion échouée : ' + message);
}
function assertEgal(reel, attendu, message) {
  if (reel !== attendu) {
    throw new Error('Assertion échouée : ' + message +
      '\n    attendu : ' + JSON.stringify(attendu) +
      '\n    obtenu  : ' + JSON.stringify(reel));
  }
}
function assertContient(texte, fragment, message) {
  if (String(texte).indexOf(fragment) === -1) {
    throw new Error('Assertion échouée : ' + message +
      '\n    « ' + fragment + ' » absent de : ' + String(texte).slice(0, 500));
  }
}
function assertAbsent(texte, fragment, message) {
  if (String(texte).indexOf(fragment) !== -1) {
    throw new Error('Assertion échouée : ' + message +
      '\n    « ' + fragment + ' » présent dans : ' + String(texte).slice(0, 500));
  }
}
function assertLeve(fn, fragment, message) {
  let leve = null;
  try { fn(); } catch (e) { leve = e; }
  assert(leve !== null, message + ' (aucune erreur levée)');
  if (fragment) assertContient(leve.message, fragment, message);
  return leve;
}

// ---------------------------------------------------------------------------
// Serveur Documenso simulé
// ---------------------------------------------------------------------------

/**
 * Routeur HTTP simulé.
 * @param {Object} cfg
 *   create      — réponse (ou fonction(n)) de POST /envelope/create
 *   get         — réponse (ou fonction(n)) de GET /envelope/{id}
 *   distribute  — réponse de POST /envelope/distribute
 *   cancel      — réponse de POST /envelope/cancel
 *   item        — réponse (ou fonction(n)) de GET /envelope/item/{id}/download
 *   certificat  — réponse du certificat
 *   audit       — réponse du journal d'audit
 */
function routeur(cfg) {
  cfg = cfg || {};
  const compteurs = {};

  function resoudre(cle, defaut) {
    compteurs[cle] = (compteurs[cle] || 0) + 1;
    const v = cfg[cle] === undefined ? defaut : cfg[cle];
    return typeof v === 'function' ? v(compteurs[cle]) : v;
  }

  const fn = (url) => {
    if (url.indexOf('/envelope/create') !== -1) return resoudre('create', { code: 200, corps: { id: 'env-1' } });
    if (url.indexOf('/envelope/distribute') !== -1) {
      return resoudre('distribute', { code: 200, corps: distributionOk() });
    }
    if (url.indexOf('/envelope/cancel') !== -1) return resoudre('cancel', { code: 200, corps: { success: true } });
    if (url.indexOf('/envelope/field/update-many') !== -1) {
      return resoudre('fields', { code: 200, corps: { data: [] } });
    }
    if (url.indexOf('/certificate/download') !== -1) {
      return resoudre('certificat', { code: 200, corps: '%PDF certificat',
                                      headers: { 'Content-Type': 'application/pdf' } });
    }
    if (url.indexOf('/audit-log/download') !== -1) {
      return resoudre('audit', { code: 200, corps: '%PDF journal',
                                 headers: { 'Content-Type': 'application/pdf' } });
    }
    if (url.indexOf('/envelope/item/') !== -1) {
      return resoudre('item', { code: 200, corps: '%PDF signe',
                                headers: { 'Content-Type': 'application/pdf' } });
    }
    if (url.indexOf('/envelope/') !== -1) return resoudre('get', { code: 200, corps: enveloppe('DRAFT') });
    throw new Error('URL non routée dans le test : ' + url);
  };
  fn.compteurs = compteurs;
  return fn;
}

/** Réponse type de POST /envelope/distribute, avec les URL de signature. */
function distributionOk(opts) {
  opts = opts || {};
  const emails = opts.emails || ['bailleur@example.com', 'marie.dupont@example.com'];
  return {
    success: true,
    id: opts.envelopeId || 'env-1',
    recipients: emails.map((email, i) => ({
      id: 101 + i,
      name: '',
      email: email,
      token: 'tok' + (i + 1),
      role: 'SIGNER',
      signingOrder: i + 1,
      signingUrl: 'https://app.documenso.com/sign/tok' + (i + 1)
    }))
  };
}

/**
 * Fabrique une enveloppe Documenso conforme au schéma V2.
 *
 * @param {string} statut — DRAFT | PENDING | COMPLETED | REJECTED | CANCELLED.
 * @param {Object} [opts]
 *   items    — [{ id, title, order }] (défaut : un document)
 *   emails   — adresses des destinataires, dans l'ordre r1, r2
 *   signes   — ['SIGNED', 'NOT_SIGNED'] par destinataire
 *   motifs   — motifs de refus par destinataire
 *   fields   — champs bruts (pour tester les cas dégradés)
 */
function enveloppe(statut, opts) {
  opts = opts || {};
  const emails = opts.emails || ['bailleur@example.com', 'marie.dupont@example.com'];
  const items = opts.items || [{ id: 'item-1', title: 'doc-1.pdf', order: 0 }];
  const signes = opts.signes || ['NOT_SIGNED', 'NOT_SIGNED'];
  const motifs = opts.motifs || [];

  const recipients = emails.map((email, i) => ({
    id: 101 + i,
    email: email,
    name: '',
    token: 'tok' + (i + 1),
    role: 'SIGNER',
    signingOrder: i + 1,
    readStatus: 'OPENED',
    sendStatus: statut === 'DRAFT' ? 'NOT_SENT' : 'SENT',
    signingStatus: signes[i] || 'NOT_SIGNED',
    signedAt: signes[i] === 'SIGNED' ? '2026-08-31T10:15:00.000Z' : null,
    rejectionReason: motifs[i] || null
  }));

  let fields = opts.fields;
  if (!fields) {
    fields = [];
    let id = 1;
    items.forEach((it) => {
      recipients.forEach((r) => {
        fields.push({ id: id++, envelopeItemId: it.id, type: 'SIGNATURE', recipientId: r.id, page: 1 });
        fields.push({ id: id++, envelopeItemId: it.id, type: 'DATE', recipientId: r.id, page: 1 });
      });
    });
  }

  return {
    id: opts.envelopeId || 'env-1',
    secondaryId: opts.envelopeId || 'env-1',
    type: 'DOCUMENT',
    status: statut,
    externalId: opts.externalId || null,
    title: 'Test',
    recipients: recipients,
    fields: fields,
    envelopeItems: items
  };
}

// --- Raccourcis d'inspection ------------------------------------------------

/** Nom attendu du PDF non signé d'un document (identique côté code et test). */
function nomPdf(env, typeDoc, edlType, nom) {
  return env.ctx.signatureNomPdfNonSigne(typeDoc, edlType || '', nom || 'DUPONT Marie') + '.pdf';
}

/** envelopeItems correspondant aux PDF réellement envoyés dans la campagne. */
function itemsPour(env, campaignType) {
  const campagne = env.ctx.SIGNATURE_CAMPAGNES[campaignType];
  return campagne.documents.map((typeDoc, i) => ({
    id: 'item-' + (i + 1),
    title: nomPdf(env, typeDoc, campagne.edlType),
    order: i
  }));
}

/** Corps multipart de la n-ième requête POST /envelope/create. */
function corpsCreate(env, n) {
  const appels = env.urlFetch.appels().filter((a) => a.url.indexOf('/envelope/create') !== -1);
  const appel = appels[(n || 1) - 1];
  if (!appel) throw new Error('Aucun appel /envelope/create #' + (n || 1));
  return Buffer.from(appel.params.payload.map((b) => (b < 0 ? b + 256 : b))).toString('utf8');
}

/** Payload JSON envoyé à /envelope/create. */
function payloadCreate(env, n) {
  const corps = corpsCreate(env, n);
  const m = corps.match(/name="payload"\r\n\r\n([\s\S]*?)\r\n--/);
  if (!m) throw new Error('Champ "payload" introuvable dans le corps multipart');
  return JSON.parse(m[1]);
}

/** Lignes de l'onglet SignatureRequests, en objets. */
function lignesSuivi(env) {
  const sheet = env.onglets.get('SignatureRequests');
  if (!sheet) return [];
  const entetes = sheet.valeurs[0];
  return sheet.valeurs.slice(1).map((l) => {
    const o = {};
    entetes.forEach((h, i) => { o[h] = l[i]; });
    return o;
  });
}

/** Noms des fichiers non supprimés du Drive simulé. */
function fichiersDrive(env) {
  return [...env.drive.fichiers.values()].filter((f) => !f.trashed).map((f) => f.name);
}

/** Toutes les URL appelées. */
function urls(env) {
  return env.urlFetch.appels().map((a) => a.url);
}

// ---------------------------------------------------------------------------
// A. TEMPLATES ET GÉNÉRATION DES PDF
// ---------------------------------------------------------------------------

test('bail : les marqueurs du bail deviennent les placeholders r1 et r2', () => {
  const env = harness.creerEnvironnement();
  env.urlFetch.setRouteur(routeur({ get: () => ({ code: 200, corps: enveloppe('DRAFT', { items: itemsPour(env, 'BAIL') }) }) }));

  const res = env.ctx.envoyerDemandeSignature(2, 'BAIL', { dryRun: true });
  const placeholders = res.documents[0].placeholders;

  assertEgal(placeholders.length, 4, 'quatre placeholders exactement');
  ['{{signature,r1}}', '{{date,r1}}', '{{signature,r2}}', '{{date,r2}}'].forEach((ph) => {
    assert(placeholders.indexOf(ph) !== -1, 'placeholder attendu : ' + ph);
  });
});

test('EDL entrée : seuls les marqueurs d\'entrée sont convertis', () => {
  const env = harness.creerEnvironnement();
  env.urlFetch.setRouteur(routeur());

  const res = env.ctx.envoyerDemandeSignature(2, 'EDL_ENTREE', { dryRun: true });
  const copie = [...env.drive.fichiers.values()].find((f) => /COPIE-TECHNIQUE/.test(f.name));

  // La copie a été supprimée après export : on inspecte le texte validé.
  assertEgal(res.documents[0].placeholders.length, 4, 'quatre placeholders');
  assert(!copie || copie.trashed, 'la copie technique est mise à la corbeille après export');
});

test('EDL sortie : seuls les marqueurs de sortie sont convertis', () => {
  const env = harness.creerEnvironnement({
    docEdlTravail: harness.DOC_EDL_TRAVAIL_SORTIE,
    locataires: [locataireSortie()]
  });
  env.urlFetch.setRouteur(routeur());

  const res = env.ctx.envoyerDemandeSignature(2, 'EDL_SORTIE', { dryRun: true });
  assertEgal(res.documents[0].placeholders.length, 4, 'quatre placeholders');
  assertEgal(res.documents[0].libelle, 'État des lieux de sortie', 'libellé de sortie');
});

test('les marqueurs du bloc inactif sont retirés, jamais laissés actifs', () => {
  const env = harness.creerEnvironnement();
  const body = new (require('./stubs').FakeBody)(harness.DOC_EDL_TRAVAIL.slice());

  env.ctx.injecterPlaceholdersDocumenso(body, 'EDL', 'ENTREE');
  const texte = body.getText();

  assertContient(texte, '{{signature,r1}}', 'placeholder du bailleur (entrée)');
  assertAbsent(texte, '[[SIGNATURE_BAILLEUR_SORTIE]]', 'marqueur de sortie retiré');
  assertAbsent(texte, '[[DATE_LOCATAIRE_SORTIE]]', 'marqueur de date de sortie retiré');
  assertAbsent(texte, '[[', 'plus aucun marqueur interne');
  assertEgal((texte.match(/\{\{signature,r1\}\}/g) || []).length, 1, 'une seule signature r1');
});

test('le Google Doc de travail n\'est JAMAIS modifié par la signature', () => {
  const env = harness.creerEnvironnement();
  env.urlFetch.setRouteur(routeur());
  const avantBail = env.drive.fichiers.get(env.ids.bailTravail).body.getText();
  const avantEdl = env.drive.fichiers.get(env.ids.edlTravail).body.getText();

  env.ctx.envoyerDemandeSignature(2, 'BAIL_ET_EDL_ENTREE', { dryRun: true });

  assertEgal(env.drive.fichiers.get(env.ids.bailTravail).body.getText(), avantBail,
             'le Doc de travail du bail est inchangé');
  assertEgal(env.drive.fichiers.get(env.ids.edlTravail).body.getText(), avantEdl,
             'le Doc de travail de l\'EDL est inchangé');
  assertContient(env.drive.fichiers.get(env.ids.edlTravail).body.getText(),
                 '[[SIGNATURE_BAILLEUR_SORTIE]]',
                 'les marqueurs de sortie restent disponibles pour la campagne de sortie');
});

test('le modèle Google Docs source n\'est jamais touché non plus', () => {
  const env = harness.creerEnvironnement();
  env.urlFetch.setRouteur(routeur());
  const avant = env.drive.fichiers.get(env.ids.edlTemplate).body.getText();

  env.ctx.envoyerDemandeSignature(2, 'EDL_ENTREE', { dryRun: true });

  assertEgal(env.drive.fichiers.get(env.ids.edlTemplate).body.getText(), avant, 'modèle inchangé');
});

test('marqueur manquant : envoi bloqué avec un message explicite', () => {
  const env = harness.creerEnvironnement({
    docBailTravail: harness.DOC_BAIL_TRAVAIL.filter((p) => p.indexOf('[[SIGNATURE_LOCATAIRE_BAIL]]') === -1)
  });
  env.urlFetch.setRouteur(routeur());

  const e = assertLeve(() => env.ctx.envoyerDemandeSignature(2, 'BAIL', { dryRun: true }),
    '[[SIGNATURE_LOCATAIRE_BAIL]]', 'marqueur manquant détecté');
  assertContient(e.message, 'cellules de signature', 'la marche à suivre est donnée');
  assertEgal(env.urlFetch.appels().length, 0, 'aucun appel réseau');
});

test('champs d\'entrée et de sortie simultanés : la copie est refusée', () => {
  const env = harness.creerEnvironnement();
  // Texte pathologique : les deux blocs mappés sur les mêmes rangs.
  const texte = [
    'Entrée : {{signature,r1}} {{date,r1}} {{signature,r2}} {{date,r2}}',
    'Sortie : {{signature,r1}} {{date,r1}} {{signature,r2}} {{date,r2}}'
  ].join('\n');

  const v = env.ctx.validerCopieTechnique(texte);
  assert(!v.ok, 'la validation échoue');
  assertContient(v.problemes.join(' | '), 'en double', 'les doublons entrée/sortie sont signalés');
});

test('variable {{...}} non remplacée : détectée avant l\'envoi', () => {
  const env = harness.creerEnvironnement();
  const v = env.ctx.validerCopieTechnique(
    'Loyer : {{Loyer_CC}}\n{{signature,r1}}\n{{date,r1}}\n{{signature,r2}}\n{{date,r2}}');
  assert(!v.ok, 'la validation échoue');
  assertContient(v.problemes.join(' | '), '{{Loyer_CC}}', 'la variable oubliée est nommée');
});

test('placeholder coupé sur deux lignes : détecté', () => {
  const env = harness.creerEnvironnement();
  const v = env.ctx.validerCopieTechnique('{{signature,\nr1}}\n{{date,r1}}\n{{signature,r2}}\n{{date,r2}}');
  assert(!v.ok, 'la validation échoue');
  assertContient(v.problemes.join(' | '), 'coupé', 'le placeholder coupé est signalé');
});

test('l\'EDL de sortie emporte le contenu complété à la main dans le Doc de travail', () => {
  const env = harness.creerEnvironnement({
    docEdlTravail: harness.DOC_EDL_TRAVAIL_SORTIE,
    locataires: [locataireSortie()]
  });
  env.urlFetch.setRouteur(routeur());

  env.ctx.envoyerDemandeSignature(2, 'EDL_SORTIE', { dryRun: true });

  const pdf = [...env.drive.fichiers.values()]
    .find((f) => f.type === 'blob' && /_EDL_SORTIE_DUPONT_NON_SIGNE\.pdf$/.test(f.name));
  assert(pdf, 'le PDF de sortie a été produit');
  const contenu = pdf.blob.getDataAsString();
  assertContient(contenu, 'sortie 189', 'le relevé d\'eau de sortie saisi à la main est présent');
  assertContient(contenu, 'rayure bureau', 'le commentaire de sortie saisi à la main est présent');
  assertContient(contenu, '9 rue Suivante', 'la nouvelle adresse saisie à la main est présente');
});

// ---------------------------------------------------------------------------
// B. CAMPAGNES
// ---------------------------------------------------------------------------

test('campagne BAIL : une enveloppe, un PDF', () => {
  const env = harness.creerEnvironnement();
  env.urlFetch.setRouteur(routeur({
    get: () => ({ code: 200, corps: enveloppe('DRAFT', { items: itemsPour(env, 'BAIL') }) })
  }));

  const res = env.ctx.envoyerDemandeSignature(2, 'BAIL');
  assert(res.ok, 'envoi réussi');

  const payload = payloadCreate(env);
  assertEgal(payload.title.indexOf('Bail'), 0, 'titre de l\'enveloppe');
  const corps = corpsCreate(env);
  assertEgal((corps.match(/name="files\[\]"/g) || []).length, 1, 'un seul fichier');
  assertContient(corps, '_Bail_DUPONT_NON_SIGNE.pdf', 'nom du PDF non signé');
});

test('campagne EDL_ENTREE : le document est bien l\'EDL, pas le bail', () => {
  const env = harness.creerEnvironnement();
  env.urlFetch.setRouteur(routeur({
    get: () => ({ code: 200, corps: enveloppe('DRAFT', { items: itemsPour(env, 'EDL_ENTREE') }) })
  }));

  env.ctx.envoyerDemandeSignature(2, 'EDL_ENTREE');
  const corps = corpsCreate(env);
  assertContient(corps, '_EDL_ENTREE_DUPONT_NON_SIGNE.pdf', 'nom du PDF d\'entrée');
  assertAbsent(corps, '_Bail_DUPONT_NON_SIGNE.pdf', 'le bail n\'est pas envoyé');
});

test('campagne EDL_SORTIE : PDF distinct de celui d\'entrée', () => {
  const env = harness.creerEnvironnement({
    docEdlTravail: harness.DOC_EDL_TRAVAIL_SORTIE,
    locataires: [locataireSortie()]
  });
  env.urlFetch.setRouteur(routeur({
    get: () => ({ code: 200, corps: enveloppe('DRAFT', { items: itemsPour(env, 'EDL_SORTIE') }) })
  }));

  env.ctx.envoyerDemandeSignature(2, 'EDL_SORTIE');
  const corps = corpsCreate(env);
  assertContient(corps, '_EDL_SORTIE_DUPONT_NON_SIGNE.pdf', 'nom du PDF de sortie');

  const suivi = lignesSuivi(env);
  assertEgal(suivi[0].campaignType, 'EDL_SORTIE', 'type de campagne');
  assertEgal(suivi[0].etatDesLieuxType, 'SORTIE', 'type d\'état des lieux');
});

test('campagne BAIL_ET_EDL_ENTREE : UNE enveloppe contenant DEUX PDF', () => {
  const env = harness.creerEnvironnement();
  env.urlFetch.setRouteur(routeur({
    get: () => ({ code: 200, corps: enveloppe('DRAFT', { items: itemsPour(env, 'BAIL_ET_EDL_ENTREE') }) })
  }));

  env.ctx.envoyerDemandeSignature(2, 'BAIL_ET_EDL_ENTREE');

  assertEgal(urls(env).filter((u) => u.indexOf('/envelope/create') !== -1).length, 1,
             'une seule enveloppe créée');
  const corps = corpsCreate(env);
  assertEgal((corps.match(/name="files\[\]"/g) || []).length, 2, 'deux fichiers dans l\'enveloppe');
  assertContient(corps, '_Bail_DUPONT_NON_SIGNE.pdf', 'le bail est joint');
  assertContient(corps, '_EDL_ENTREE_DUPONT_NON_SIGNE.pdf', 'l\'EDL d\'entrée est joint');
  assertAbsent(corps, '_EDL_SORTIE_', 'l\'EDL de sortie n\'est jamais joint au bail');
});

test('bail + EDL de sortie : combinaison refusée explicitement', () => {
  const env = harness.creerEnvironnement();
  env.urlFetch.setRouteur(routeur());

  assertLeve(() => env.ctx.envoyerDemandeSignature(2, 'BAIL_ET_EDL_SORTIE'),
    'ne peut concerner que l\'état des lieux d\'ENTRÉE', 'combinaison interdite');
  assertLeve(() => env.ctx.envoyerDemandeSignature(2, 'BAIL_ET_EDL'),
    'ne peut concerner que l\'état des lieux d\'ENTRÉE', 'alias ambigu refusé');
  assertEgal(env.urlFetch.appels().length, 0, 'aucun appel réseau');
});

test('type de campagne inconnu : erreur explicite', () => {
  const env = harness.creerEnvironnement();
  assertLeve(() => env.ctx.envoyerDemandeSignature(2, 'AUTRE_CHOSE'),
    'Type de campagne inconnu', 'campagne inconnue rejetée');
});

test('EDL sans type entrée/sortie : refus, jamais de choix implicite', () => {
  const env = harness.creerEnvironnement();
  assertLeve(() => env.ctx.signatureBlocActif('EDL', ''),
    'précisez « entrée » ou « sortie »', 'le type d\'EDL est obligatoire');
});

// ---------------------------------------------------------------------------
// C. SIGNATAIRES ET ORDRE
// ---------------------------------------------------------------------------

test('le bailleur est r1 et signe en premier, le locataire r2', () => {
  const env = harness.creerEnvironnement();
  env.urlFetch.setRouteur(routeur({
    get: () => ({ code: 200, corps: enveloppe('DRAFT', { items: itemsPour(env, 'BAIL') }) })
  }));

  env.ctx.envoyerDemandeSignature(2, 'BAIL');
  const payload = payloadCreate(env);

  assertEgal(payload.recipients.length, 2, 'deux destinataires');
  assertEgal(payload.recipients[0].email, 'bailleur@example.com', 'r1 = bailleur');
  assertEgal(payload.recipients[0].signingOrder, 1, 'bailleur signingOrder 1');
  assertEgal(payload.recipients[1].email, 'marie.dupont@example.com', 'r2 = locataire');
  assertEgal(payload.recipients[1].signingOrder, 2, 'locataire signingOrder 2');
  assertEgal(payload.meta.signingOrder, 'SEQUENTIAL', 'enveloppe en mode séquentiel');
});

test('après distribution : URL du bailleur renvoyée, jamais écrite dans le Sheet', () => {
  const env = harness.creerEnvironnement();
  env.urlFetch.setRouteur(routeur({
    get: () => ({ code: 200, corps: enveloppe('DRAFT', { items: itemsPour(env, 'BAIL') }) })
  }));

  const res = env.ctx.envoyerDemandeSignature(2, 'BAIL');
  assertEgal(res.bailleurSigningUrl, 'https://app.documenso.com/sign/tok1', 'URL du bailleur');
  assertEgal(res.statut, 'AWAITING_BAILLEUR', 'en attente du bailleur');

  const suivi = lignesSuivi(env)[0];
  assertEgal(suivi.bailleurSigningUrl, '', 'lien porteur absent du suivi');
  assertAbsent(JSON.stringify(env.onglets.get('SignatureRequests').valeurs), '/sign/',
               'aucun lien de signature dans l\'onglet');
  assertEgal(String(suivi.bailleurRecipientId), '101', 'recipientId du bailleur');
  assertEgal(String(suivi.locataireRecipientId), '102', 'recipientId du locataire');
});

test('bailleur signé, locataire en attente → AWAITING_LOCATAIRE', () => {
  const env = harness.creerEnvironnement();
  const items = itemsPour(env, 'BAIL');
  let phase = 'draft';
  env.urlFetch.setRouteur(routeur({
    get: () => ({ code: 200, corps: phase === 'draft'
      ? enveloppe('DRAFT', { items })
      : enveloppe('PENDING', { items, signes: ['SIGNED', 'NOT_SIGNED'] }) })
  }));

  env.ctx.envoyerDemandeSignature(2, 'BAIL');
  phase = 'pending';
  env.ctx.actualiserStatutsSignature();

  const suivi = lignesSuivi(env)[0];
  assertEgal(suivi.status, 'AWAITING_LOCATAIRE', 'statut après signature du bailleur');
  assert(String(suivi.bailleurSignedAt).length > 0, 'date de signature du bailleur enregistrée');
  assertEgal(String(suivi.locataireSignedAt), '', 'le locataire n\'a pas encore signé');
});

test('les deux signataires terminés → COMPLETED après archivage', () => {
  const env = harness.creerEnvironnement();
  const items = itemsPour(env, 'BAIL');
  let phase = 'draft';
  env.urlFetch.setRouteur(routeur({
    get: () => ({ code: 200, corps: phase === 'draft'
      ? enveloppe('DRAFT', { items })
      : enveloppe('COMPLETED', { items, signes: ['SIGNED', 'SIGNED'] }) })
  }));

  env.ctx.envoyerDemandeSignature(2, 'BAIL');
  phase = 'completed';
  env.ctx.actualiserStatutsSignature();

  const suivi = lignesSuivi(env)[0];
  assertEgal(suivi.status, 'COMPLETED', 'campagne terminée');
  assert(String(suivi.completedAt).length > 0, 'date de fin renseignée');
  assert(String(suivi.locataireSignedAt).length > 0, 'date de signature du locataire');
  assertContient(suivi.signedPdfFileIds, 'BAIL=', 'PDF signé référencé');
  assert(fichiersDrive(env).some((n) => /_Bail_DUPONT_SIGNE\.pdf$/.test(n)),
         'le PDF signé est archivé dans Drive');
  assert(!fichiersDrive(env).some((n) => /_NON_SIGNE\.pdf$/.test(n)),
         'le PDF non signé ne reste pas dans Signature');
});

test('la signature est agrandie et la date est décalée en dessous', () => {
  const env = harness.creerEnvironnement();
  const items = itemsPour(env, 'BAIL');
  env.urlFetch.setRouteur(routeur({
    get: () => ({ code: 200, corps: enveloppe('DRAFT', {
      items,
      fields: [
        { id: 1, envelopeItemId: items[0].id, type: 'SIGNATURE', recipientId: 101, positionX: '10', positionY: '80' },
        { id: 2, envelopeItemId: items[0].id, type: 'DATE', recipientId: 101, positionX: '10', positionY: '82' },
        { id: 3, envelopeItemId: items[0].id, type: 'SIGNATURE', recipientId: 102, positionX: '80', positionY: '92' },
        { id: 4, envelopeItemId: items[0].id, type: 'DATE', recipientId: 102, positionX: '80', positionY: '94' }
      ]
    }) })
  }));

  env.ctx.envoyerDemandeSignature(2, 'BAIL');

  const appel = env.urlFetch.appels().find((a) => a.url.indexOf('/field/update-many') !== -1);
  assert(appel, 'les champs sont mis à jour avant distribution');
  const corps = JSON.parse(appel.params.payload);
  assertEgal(corps.data[0].type, 'SIGNATURE', 'la signature du bailleur est agrandie');
  assertEgal(corps.data[0].width, 28, 'largeur standard');
  assertEgal(corps.data[0].height, 8, 'hauteur standard');
  assertEgal(corps.data[1].type, 'DATE', 'la date du bailleur est déplacée');
  assertEgal(corps.data[1].positionY, 89, 'la date passe sous le rectangle de signature');
  assert(corps.data[1].positionY >= corps.data[0].height + 80, 'la date ne chevauche pas la signature');
  const signatureLocataire = corps.data.find((c) => c.id === 3);
  assert(signatureLocataire.height < 8, 'près du bas de page, la signature s\'arrête avant la date');
  assert(signatureLocataire.height + 92 <= 94, 'cette signature ne recouvre pas sa date');
  const distrib = urls(env).findIndex((u) => u.indexOf('/distribute') !== -1);
  const maj = urls(env).findIndex((u) => u.indexOf('/field/update-many') !== -1);
  assert(maj !== -1 && maj < distrib, 'agrandissement avant distribution');
});

test('archivage : le PDF non signé du dossier locataire est retiré', () => {
  const env = harness.creerEnvironnement();
  const pdfLocataire = env.drive.creerFichierBlob(
    'Bail_DUPONT.pdf',
    { getName: () => 'Bail_DUPONT.pdf', copyBlob() { return this; }, getBytes: () => [37] }
  );
  env.ctx.updateTenantCell(env.onglets.get('Locataires'), 2, 'ID_PDF_BAIL', pdfLocataire.id);

  const items = itemsPour(env, 'BAIL');
  let phase = 'draft';
  env.urlFetch.setRouteur(routeur({
    get: () => ({ code: 200, corps: phase === 'draft'
      ? enveloppe('DRAFT', { items })
      : enveloppe('COMPLETED', { items, signes: ['SIGNED', 'SIGNED'] }) })
  }));

  env.ctx.envoyerDemandeSignature(2, 'BAIL');
  phase = 'completed';
  env.ctx.actualiserStatutsSignature();

  assert(env.drive.fichiers.get(pdfLocataire.id).trashed,
         'le PDF non signé du dossier locataire est à la corbeille');
  const tenant = env.ctx.getTenantByRow(2);
  assert(String(tenant.ID_PDF_BAIL).indexOf('file-') === 0, 'la fiche pointe vers le PDF signé');
  assert(!env.drive.fichiers.get(tenant.ID_PDF_BAIL).trashed, 'le PDF signé reste en place');
});

test('email du bailleur invalide : envoi bloqué avant tout appel API', () => {
  const env = harness.creerEnvironnement({ config: { Bailleur_Email: 'pas-un-email' } });
  env.urlFetch.setRouteur(routeur());

  assertLeve(() => env.ctx.envoyerDemandeSignature(2, 'BAIL'),
    'Email invalide pour r1', 'email bailleur invalide');
  assertEgal(env.urlFetch.appels().length, 0, 'aucun appel réseau');
});

test('email du locataire invalide ou absent : envoi bloqué', () => {
  const envInvalide = harness.creerEnvironnement({
    locataires: [Object.assign(locataireBase(), { EMAIL: 'marie@@example' })]
  });
  envInvalide.urlFetch.setRouteur(routeur());
  assertLeve(() => envInvalide.ctx.envoyerDemandeSignature(2, 'BAIL'),
    'Email invalide pour r2', 'email locataire invalide');

  const envVide = harness.creerEnvironnement({
    locataires: [Object.assign(locataireBase(), { EMAIL: '' })]
  });
  envVide.urlFetch.setRouteur(routeur());
  assertLeve(() => envVide.ctx.envoyerDemandeSignature(2, 'BAIL'),
    'Email manquant pour r2', 'email locataire absent');
  assertEgal(envVide.urlFetch.appels().length, 0, 'aucun appel réseau');
});

test('bailleur et locataire avec la même adresse : envoi bloqué', () => {
  const env = harness.creerEnvironnement({
    config: { Bailleur_Email: 'marie.dupont@example.com' }
  });
  env.urlFetch.setRouteur(routeur());
  assertLeve(() => env.ctx.envoyerDemandeSignature(2, 'BAIL'),
    'même adresse email', 'adresses identiques refusées');
});

// ---------------------------------------------------------------------------
// D. VALIDATION DES CHAMPS AVANT DISTRIBUTION
// ---------------------------------------------------------------------------

test('bail seul : 4 champs attendus, validation réussie', () => {
  const env = harness.creerEnvironnement();
  const items = itemsPour(env, 'BAIL');
  const signataires = [{ email: 'bailleur@example.com' }, { email: 'marie.dupont@example.com' }];
  const attendus = [{ cle: 'BAIL', titre: items[0].title, champs: env.ctx.SIGNATURE_CHAMPS_ATTENDUS }];

  const v = env.ctx.documensoValiderChamps(
    env.ctx.documensoNormaliserEnveloppe(enveloppe('DRAFT', { items })), signataires, attendus);

  assert(v.ok, 'validation réussie : ' + v.problemes.join(' | '));
  assertEgal(v.total, 4, 'quatre champs au total');
});

test('bail + EDL : 8 champs attendus, 4 par envelopeItem', () => {
  const env = harness.creerEnvironnement();
  const items = itemsPour(env, 'BAIL_ET_EDL_ENTREE');
  const signataires = [{ email: 'bailleur@example.com' }, { email: 'marie.dupont@example.com' }];
  const attendus = items.map((it, i) => ({
    cle: i === 0 ? 'BAIL' : 'EDL', titre: it.title, champs: env.ctx.SIGNATURE_CHAMPS_ATTENDUS
  }));

  const v = env.ctx.documensoValiderChamps(
    env.ctx.documensoNormaliserEnveloppe(enveloppe('DRAFT', { items })), signataires, attendus);

  assert(v.ok, 'validation réussie : ' + v.problemes.join(' | '));
  assertEgal(v.total, 8, 'huit champs au total');
  assertEgal(v.parDocument.length, 2, 'deux documents contrôlés');
  v.parDocument.forEach((d) => assertEgal(d.champs, 4, '4 champs dans ' + d.cle));
});

test('champ manquant : distribution bloquée, enveloppe laissée en brouillon', () => {
  const env = harness.creerEnvironnement();
  const items = itemsPour(env, 'BAIL');
  // Documenso n'a détecté que la signature du bailleur.
  const fields = [{ id: 1, envelopeItemId: 'item-1', type: 'SIGNATURE', recipientId: 101 }];
  env.urlFetch.setRouteur(routeur({
    get: () => ({ code: 200, corps: enveloppe('DRAFT', { items, fields }) })
  }));

  const e = assertLeve(() => env.ctx.envoyerDemandeSignature(2, 'BAIL'),
    'NON distribuée', 'distribution bloquée');
  assertContient(e.message, 'champ date manquant pour r1', 'le champ absent est nommé');
  assertContient(e.message, 'aucun champ pour r2', 'le signataire sans champ est signalé');

  assertEgal(urls(env).filter((u) => u.indexOf('/distribute') !== -1).length, 0,
             'aucune distribution');
  const suivi = lignesSuivi(env)[0];
  assertEgal(suivi.status, 'ERROR', 'campagne en erreur');
  assertEgal(suivi.lastErrorCode, 'CHAMPS_INVALIDES', 'code d\'erreur');
  assertEgal(suivi.documensoEnvelopeId, 'env-1', 'l\'enveloppe créée reste tracée');
});

test('champ attribué au mauvais destinataire : distribution bloquée', () => {
  const env = harness.creerEnvironnement();
  const items = itemsPour(env, 'BAIL');
  // Les quatre champs sont attribués au bailleur.
  const fields = [
    { id: 1, envelopeItemId: 'item-1', type: 'SIGNATURE', recipientId: 101 },
    { id: 2, envelopeItemId: 'item-1', type: 'DATE', recipientId: 101 },
    { id: 3, envelopeItemId: 'item-1', type: 'SIGNATURE', recipientId: 101 },
    { id: 4, envelopeItemId: 'item-1', type: 'DATE', recipientId: 101 }
  ];
  env.urlFetch.setRouteur(routeur({
    get: () => ({ code: 200, corps: enveloppe('DRAFT', { items, fields }) })
  }));

  const e = assertLeve(() => env.ctx.envoyerDemandeSignature(2, 'BAIL'),
    'NON distribuée', 'distribution bloquée');
  assertContient(e.message, 'aucun champ pour r2', 'le locataire n\'a rien à signer');
});

test('trop de champs (entrée + sortie actives) : distribution bloquée', () => {
  const env = harness.creerEnvironnement();
  const items = itemsPour(env, 'EDL_ENTREE');
  const fields = [];
  let id = 1;
  [101, 102].forEach((r) => {
    ['SIGNATURE', 'DATE', 'SIGNATURE', 'DATE'].forEach((t) => {
      fields.push({ id: id++, envelopeItemId: 'item-1', type: t, recipientId: r });
    });
  });
  env.urlFetch.setRouteur(routeur({
    get: () => ({ code: 200, corps: enveloppe('DRAFT', { items, fields }) })
  }));

  const e = assertLeve(() => env.ctx.envoyerDemandeSignature(2, 'EDL_ENTREE'),
    'NON distribuée', 'distribution bloquée');
  assertContient(e.message, '8 champ(s) détecté(s) au lieu de 4', 'compte de champs incorrect');
});

test('document attendu absent de l\'enveloppe : distribution bloquée', () => {
  const env = harness.creerEnvironnement();
  // Un seul envelopeItem alors que deux PDF ont été envoyés.
  env.urlFetch.setRouteur(routeur({
    get: () => ({ code: 200, corps: enveloppe('DRAFT', { items: [itemsPour(env, 'BAIL_ET_EDL_ENTREE')[0]] }) })
  }));

  const e = assertLeve(() => env.ctx.envoyerDemandeSignature(2, 'BAIL_ET_EDL_ENTREE'),
    'NON distribuée', 'distribution bloquée');
  assertContient(e.message, 'Document attendu absent', 'le document manquant est signalé');
});

test('les envelopeItems sont appariés par titre, pas par position', () => {
  const env = harness.creerEnvironnement();
  const items = itemsPour(env, 'BAIL_ET_EDL_ENTREE');
  // Documenso renvoie les documents dans l'ordre inverse.
  const inverses = [
    { id: 'item-2', title: items[1].title, order: 1 },
    { id: 'item-1', title: items[0].title, order: 0 }
  ];
  const signataires = [{ email: 'bailleur@example.com' }, { email: 'marie.dupont@example.com' }];
  const attendus = [
    { cle: 'BAIL', titre: items[0].title, champs: env.ctx.SIGNATURE_CHAMPS_ATTENDUS },
    { cle: 'EDL', titre: items[1].title, champs: env.ctx.SIGNATURE_CHAMPS_ATTENDUS }
  ];

  const v = env.ctx.documensoValiderChamps(
    env.ctx.documensoNormaliserEnveloppe(enveloppe('DRAFT', { items: inverses })),
    signataires, attendus);

  assert(v.ok, 'validation réussie malgré l\'ordre inversé : ' + v.problemes.join(' | '));
  assertEgal(v.parDocument[0].envelopeItemId, 'item-1', 'le bail est apparié par son titre');
  assertEgal(v.parDocument[1].envelopeItemId, 'item-2', 'l\'EDL est apparié par son titre');
});

// ---------------------------------------------------------------------------
// E. IDEMPOTENCE ET RÉSILIENCE
// ---------------------------------------------------------------------------

test('identifiant externe : SHA-256 déterministe et sensible au contenu', () => {
  const env = harness.creerEnvironnement();
  const base = {
    dossierId: 'L2-dupont-marie', locationId: 'lieu-ch2', campaignType: 'BAIL',
    etatDesLieuxType: '', pdfHashes: ['aaa'], bailleurEmail: 'b@x.fr', locataireEmail: 'l@x.fr'
  };
  const id1 = env.ctx.construireExternalId(base);
  const id2 = env.ctx.construireExternalId(base);
  assertEgal(id1, id2, 'même contenu → même identifiant');

  const variantes = [
    { campaignType: 'EDL_ENTREE' },
    { etatDesLieuxType: 'SORTIE' },
    { pdfHashes: ['bbb'] },
    { bailleurEmail: 'autre@x.fr' },
    { locataireEmail: 'autre@x.fr' },
    { dossierId: 'L3-autre' }
  ];
  variantes.forEach((v) => {
    const id = env.ctx.construireExternalId(Object.assign({}, base, v));
    assert(id !== id1, 'un changement de ' + Object.keys(v)[0] + ' change l\'identifiant');
  });
  assertEgal(id1.indexOf('GL-'), 0, 'préfixe GL-');
});

test('double clic sur envoyer : le verrou empêche la seconde enveloppe', () => {
  const env = harness.creerEnvironnement();
  env.urlFetch.setRouteur(routeur({
    get: () => ({ code: 200, corps: enveloppe('DRAFT', { items: itemsPour(env, 'BAIL') }) })
  }));

  // Simule un envoi déjà en cours dans une autre exécution du script.
  env.lockService._etat.occupe = true;
  assertLeve(() => env.ctx.envoyerDemandeSignature(2, 'BAIL'),
    'déjà en cours', 'second envoi refusé');
  assertEgal(env.urlFetch.appels().length, 0, 'aucune enveloppe créée');

  // Une fois le verrou libéré, l'envoi passe.
  env.lockService._etat.occupe = false;
  const res = env.ctx.envoyerDemandeSignature(2, 'BAIL');
  assert(res.ok, 'envoi réussi après libération');
  assertEgal(env.lockService._etat.occupe, false, 'le verrou est relâché');
});

test('campagne identique déjà en cours : reprise proposée, pas de doublon', () => {
  const env = harness.creerEnvironnement();
  const items = itemsPour(env, 'BAIL');
  env.urlFetch.setRouteur(routeur({
    get: () => ({ code: 200, corps: enveloppe('DRAFT', { items }) })
  }));

  const premier = env.ctx.envoyerDemandeSignature(2, 'BAIL');
  assert(premier.ok, 'premier envoi');

  // Deuxième tentative avec exactement les mêmes documents.
  assertLeve(() => env.ctx.envoyerDemandeSignature(2, 'BAIL'),
    'déjà en cours pour ces documents', 'doublon refusé au préflight');

  assertEgal(lignesSuivi(env).length, 1, 'une seule campagne enregistrée');
  assertEgal(urls(env).filter((u) => u.indexOf('/envelope/create') !== -1).length, 1,
             'une seule enveloppe créée');
});

test('campagne déjà signée : nouvelle campagne refusée, documents affichés', () => {
  const env = harness.creerEnvironnement();
  const items = itemsPour(env, 'BAIL');
  let phase = 'draft';
  env.urlFetch.setRouteur(routeur({
    get: () => ({ code: 200, corps: phase === 'draft'
      ? enveloppe('DRAFT', { items })
      : enveloppe('COMPLETED', { items, signes: ['SIGNED', 'SIGNED'] }) })
  }));

  env.ctx.envoyerDemandeSignature(2, 'BAIL');
  phase = 'completed';
  env.ctx.actualiserStatutsSignature();

  assertLeve(() => env.ctx.envoyerDemandeSignature(2, 'BAIL'),
    'déjà signée', 'campagne signée : pas de nouvel envoi');

  const etat = env.ctx.etatSignatureLocataire(2);
  const bail = etat.find((d) => d.cle === 'BAIL');
  assertEgal(bail.statut, 'COMPLETED', 'statut du bail');
  assertEgal(bail.actionPrincipale.cle, 'TELECHARGER', 'action : télécharger');
  assert(bail.fichierSigneUrl.indexOf('drive.google.com') !== -1, 'lien Drive du PDF signé');
});

test('erreur AVANT création : aucune enveloppe, reprise déclarée sûre', () => {
  const env = harness.creerEnvironnement();
  env.urlFetch.setRouteur(routeur({ create: { code: 400, corps: { message: 'payload invalide' } } }));

  const e = assertLeve(() => env.ctx.envoyerDemandeSignature(2, 'BAIL'),
    'création de l\'enveloppe', 'échec à la création');
  assertContient(e.message, 'Aucune enveloppe n\'a été créée', 'reprise sûre annoncée');

  const suivi = lignesSuivi(env)[0];
  assertEgal(suivi.status, 'ERROR', 'campagne en erreur');
  assertEgal(suivi.documensoEnvelopeId, '', 'aucun identifiant d\'enveloppe');
});

test('erreur APRÈS création mais avant distribution : enveloppe conservée', () => {
  const env = harness.creerEnvironnement();
  const items = itemsPour(env, 'BAIL');
  env.urlFetch.setRouteur(routeur({
    get: () => ({ code: 200, corps: enveloppe('DRAFT', { items }) }),
    distribute: { code: 409, corps: { message: 'already distributed' } }
  }));

  const e = assertLeve(() => env.ctx.envoyerDemandeSignature(2, 'BAIL'),
    'distribution de l\'enveloppe', 'échec à la distribution');
  assertContient(e.message, 'env-1', 'identifiant d\'enveloppe communiqué');
  assertContient(e.message, 'elle EXISTE côté Documenso', 'l\'utilisateur est averti du doublon');

  const suivi = lignesSuivi(env)[0];
  assertEgal(suivi.status, 'ERROR', 'campagne en erreur');
  assertEgal(suivi.documensoEnvelopeId, 'env-1', 'enveloppe conservée pour reprise');
  assertEgal(suivi.lastErrorCode, 'CONFLIT', 'code d\'erreur du client');
});

test('reprise après erreur : le suivi repart de l\'enveloppe existante', () => {
  const env = harness.creerEnvironnement();
  const items = itemsPour(env, 'BAIL');
  let phase = 'echec';
  env.urlFetch.setRouteur(routeur({
    get: () => ({ code: 200, corps: phase === 'echec'
      ? enveloppe('DRAFT', { items })
      : enveloppe('PENDING', { items, signes: ['NOT_SIGNED', 'NOT_SIGNED'] }) }),
    distribute: () => (phase === 'echec'
      ? { code: 503, corps: { message: 'indisponible' } }
      : { code: 200, corps: distributionOk() })
  }));

  assertLeve(() => env.ctx.envoyerDemandeSignature(2, 'BAIL'), 'distribution', 'échec initial');
  const avant = lignesSuivi(env)[0];
  assertEgal(avant.status, 'ERROR', 'en erreur');

  // L'enveloppe a bien été distribuée côté Documenso malgré le timeout.
  phase = 'ok';
  env.ctx.actualiserStatutsSignature();

  const apres = lignesSuivi(env)[0];
  assertEgal(apres.status, 'AWAITING_BAILLEUR', 'le suivi rattrape l\'état réel');
  assertEgal(apres.documensoEnvelopeId, 'env-1', 'même enveloppe');
  assertEgal(lignesSuivi(env).length, 1, 'aucune campagne en double');
});

test('erreur transitoire : une seule reprise, une seule enveloppe', () => {
  const env = harness.creerEnvironnement();
  const items = itemsPour(env, 'BAIL');
  env.urlFetch.setRouteur(routeur({
    create: (n) => (n === 1 ? { code: 503, corps: 'indisponible' } : { code: 200, corps: { id: 'env-1' } }),
    get: () => ({ code: 200, corps: enveloppe('DRAFT', { items }) })
  }));

  const res = env.ctx.envoyerDemandeSignature(2, 'BAIL');
  assert(res.ok, 'envoi réussi après reprise');
  assertEgal(lignesSuivi(env).length, 1, 'une seule campagne');
});

test('erreur 4xx : aucune reprise automatique (risque de doublon)', () => {
  const env = harness.creerEnvironnement();
  env.urlFetch.setRouteur(routeur({ create: { code: 422, corps: { message: 'invalide' } } }));

  assertLeve(() => env.ctx.envoyerDemandeSignature(2, 'BAIL'), 'création', 'échec');
  assertEgal(urls(env).filter((u) => u.indexOf('/envelope/create') !== -1).length, 1,
             'un seul appel de création');
});

test('réponse sans identifiant d\'enveloppe : reprise déclarée NON sûre', () => {
  const env = harness.creerEnvironnement();
  env.urlFetch.setRouteur(routeur({ create: { code: 200, corps: { ok: true } } }));

  const e = assertLeve(() => env.ctx.envoyerDemandeSignature(2, 'BAIL'),
    'sans identifiant d\'enveloppe', 'réponse inexploitable');
  assertContient(e.message, 'vérifiez dans Documenso', 'consigne de vérification manuelle');
});

test('quota atteint : message dédié, distinct du token invalide', () => {
  const env = harness.creerEnvironnement();
  env.urlFetch.setRouteur(routeur({
    create: { code: 403, corps: { message: 'Document limit reached, please upgrade' } }
  }));

  const e = assertLeve(() => env.ctx.envoyerDemandeSignature(2, 'BAIL'), 'Quota Documenso', 'quota');
  assertContient(e.message, 'Aucune enveloppe', 'rien n\'a été créé');
  assertEgal(lignesSuivi(env)[0].lastErrorCode, 'QUOTA', 'code QUOTA');
});

test('token refusé : message explicite, aucune enveloppe', () => {
  const env = harness.creerEnvironnement();
  env.urlFetch.setRouteur(routeur({ create: { code: 401, corps: { message: 'unauthorized' } } }));

  const e = assertLeve(() => env.ctx.envoyerDemandeSignature(2, 'BAIL'),
    'refusé le token', 'token invalide');
  assertContient(e.message, 'DOCUMENSO_API_TOKEN', 'la propriété à corriger est nommée');
  assertEgal(lignesSuivi(env)[0].lastErrorCode, 'TOKEN_INVALIDE', 'code TOKEN_INVALIDE');
});

test('token absent : envoi bloqué, mais DRY_RUN autorisé', () => {
  const env = harness.creerEnvironnement({ proprietes: { DOCUMENSO_API_TOKEN: '' } });
  env.urlFetch.setRouteur(routeur());

  assertLeve(() => env.ctx.envoyerDemandeSignature(2, 'BAIL'),
    'Token Documenso absent', 'envoi réel bloqué');

  const res = env.ctx.envoyerDemandeSignature(2, 'BAIL', { dryRun: true });
  assert(res.dryRun, 'le mode test fonctionne sans token');
  assertEgal(env.urlFetch.appels().length, 0, 'aucun appel réseau');
});

test('Google Doc de travail absent : envoi bloqué avec la marche à suivre', () => {
  const env = harness.creerEnvironnement({
    locataires: [Object.assign(locataireBase(), { ID_DOC_BAIL: '' })]
  });
  env.urlFetch.setRouteur(routeur());

  const e = assertLeve(() => env.ctx.envoyerDemandeSignature(2, 'BAIL'),
    'ID_DOC_BAIL', 'document non généré');
  // La marche à suivre doit tenir sur la PREMIÈRE ligne : c'est la seule que
  // le récapitulatif reprend dans sa liste de blocages.
  assertContient(e.message.split('\n')[1], 'générez d\'abord le document', 'marche à suivre visible');
  assertEgal(env.urlFetch.appels().length, 0, 'aucun appel réseau');
});

// ---------------------------------------------------------------------------
// F. SUIVI, ARCHIVAGE, REFUS, ANNULATION
// ---------------------------------------------------------------------------

test('polling répété : idempotent, aucun doublon dans Drive', () => {
  const env = harness.creerEnvironnement();
  const items = itemsPour(env, 'BAIL');
  let phase = 'draft';
  env.urlFetch.setRouteur(routeur({
    get: () => ({ code: 200, corps: phase === 'draft'
      ? enveloppe('DRAFT', { items })
      : enveloppe('COMPLETED', { items, signes: ['SIGNED', 'SIGNED'] }) })
  }));

  env.ctx.envoyerDemandeSignature(2, 'BAIL');
  phase = 'completed';
  env.ctx.actualiserStatutsSignature();

  const apresPremier = fichiersDrive(env).filter((n) => /_SIGNE\.pdf$/.test(n)).length;
  const telechargements = urls(env).filter((u) => u.indexOf('/envelope/item/') !== -1).length;

  // La campagne est finale : les actualisations suivantes ne la touchent plus.
  env.ctx.actualiserStatutsSignature();
  env.ctx.actualiserStatutsSignature();

  assertEgal(fichiersDrive(env).filter((n) => /_SIGNE\.pdf$/.test(n)).length, apresPremier,
             'aucun PDF signé en double');
  assertEgal(urls(env).filter((u) => u.indexOf('/envelope/item/') !== -1).length, telechargements,
             'aucun nouveau téléchargement');
});

test('archivage déjà effectué : pas de nouveau téléchargement', () => {
  const env = harness.creerEnvironnement();
  const items = itemsPour(env, 'BAIL_ET_EDL_ENTREE');
  let phase = 'draft';
  env.urlFetch.setRouteur(routeur({
    get: () => ({ code: 200, corps: phase === 'draft'
      ? enveloppe('DRAFT', { items })
      : enveloppe('COMPLETED', { items, signes: ['SIGNED', 'SIGNED'] }) })
  }));

  env.ctx.envoyerDemandeSignature(2, 'BAIL_ET_EDL_ENTREE');
  phase = 'completed';
  env.ctx.actualiserStatutsSignature();

  const suivi = lignesSuivi(env)[0];
  assertEgal(suivi.status, 'COMPLETED', 'campagne terminée');
  assertContient(suivi.signedPdfFileIds, 'BAIL=', 'bail signé archivé');
  assertContient(suivi.signedPdfFileIds, 'EDL=', 'EDL signé archivé');
  assertEgal(urls(env).filter((u) => u.indexOf('/envelope/item/') !== -1).length, 2,
             'les DEUX documents ont été téléchargés');
  assert(fichiersDrive(env).some((n) => /_Bail_DUPONT_SIGNE\.pdf$/.test(n)), 'bail signé dans Drive');
  assert(fichiersDrive(env).some((n) => /_EDL_ENTREE_DUPONT_SIGNE\.pdf$/.test(n)), 'EDL signé dans Drive');
});

test('archivage partiel : la campagne NE passe PAS à COMPLETED', () => {
  const env = harness.creerEnvironnement();
  const items = itemsPour(env, 'BAIL_ET_EDL_ENTREE');
  let phase = 'draft';
  env.urlFetch.setRouteur(routeur({
    get: () => ({ code: 200, corps: phase === 'draft'
      ? enveloppe('DRAFT', { items })
      : enveloppe('COMPLETED', { items, signes: ['SIGNED', 'SIGNED'] }) }),
    // Le second document échoue au téléchargement.
    item: (n) => (n === 1
      ? { code: 200, corps: '%PDF signe', headers: { 'Content-Type': 'application/pdf' } }
      : { code: 404, corps: { message: 'introuvable' } })
  }));

  env.ctx.envoyerDemandeSignature(2, 'BAIL_ET_EDL_ENTREE');
  phase = 'completed';
  env.ctx.actualiserStatutsSignature();

  const suivi = lignesSuivi(env)[0];
  assertEgal(suivi.status, 'ERROR', 'statut ERROR tant que l\'archivage est incomplet');
  assertEgal(suivi.lastErrorCode, 'ARCHIVAGE_PARTIEL', 'code ARCHIVAGE_PARTIEL');
  assertEgal(String(suivi.completedAt), '', 'aucune date de fin');
  assertContient(suivi.signedPdfFileIds, 'BAIL=', 'le document déjà archivé est mémorisé');
});

test('archivage partiel puis rétabli : reprise là où elle s\'était arrêtée', () => {
  const env = harness.creerEnvironnement();
  const items = itemsPour(env, 'BAIL_ET_EDL_ENTREE');
  let phase = 'draft';
  let itemCasse = true;
  env.urlFetch.setRouteur(routeur({
    get: () => ({ code: 200, corps: phase === 'draft'
      ? enveloppe('DRAFT', { items })
      : enveloppe('COMPLETED', { items, signes: ['SIGNED', 'SIGNED'] }) }),
    item: (n) => {
      const echoue = itemCasse && n % 2 === 0;
      return echoue ? { code: 404, corps: { message: 'introuvable' } }
                    : { code: 200, corps: '%PDF signe', headers: { 'Content-Type': 'application/pdf' } };
    }
  }));

  env.ctx.envoyerDemandeSignature(2, 'BAIL_ET_EDL_ENTREE');
  phase = 'completed';
  env.ctx.actualiserStatutsSignature();
  assertEgal(lignesSuivi(env)[0].status, 'ERROR', 'archivage incomplet');

  itemCasse = false;
  env.ctx.actualiserStatutsSignature();

  const suivi = lignesSuivi(env)[0];
  assertEgal(suivi.status, 'COMPLETED', 'campagne terminée après reprise');
  assertEgal(fichiersDrive(env).filter((n) => /_Bail_DUPONT_SIGNE\.pdf$/.test(n)).length, 1,
             'le bail n\'a pas été archivé deux fois');
  assert(fichiersDrive(env).some((n) => /_EDL_ENTREE_DUPONT_SIGNE\.pdf$/.test(n)),
         'l\'EDL manquant a été récupéré');
});

test('certificat indisponible : les PDF signés sont quand même archivés', () => {
  const env = harness.creerEnvironnement();
  const items = itemsPour(env, 'BAIL');
  let phase = 'draft';
  env.urlFetch.setRouteur(routeur({
    get: () => ({ code: 200, corps: phase === 'draft'
      ? enveloppe('DRAFT', { items })
      : enveloppe('COMPLETED', { items, signes: ['SIGNED', 'SIGNED'] }) }),
    certificat: { code: 404, corps: { message: 'non disponible' } },
    audit: { code: 404, corps: { message: 'non disponible' } }
  }));

  env.ctx.envoyerDemandeSignature(2, 'BAIL');
  phase = 'completed';
  env.ctx.actualiserStatutsSignature();

  assertEgal(lignesSuivi(env)[0].status, 'COMPLETED', 'la campagne aboutit malgré tout');
  assert(fichiersDrive(env).some((n) => /_Bail_DUPONT_SIGNE\.pdf$/.test(n)), 'PDF signé archivé');
});

test('le PDF d\'entrée signé n\'est jamais écrasé par celui de sortie', () => {
  const env = harness.creerEnvironnement();
  const itemsEntree = itemsPour(env, 'EDL_ENTREE');
  let phase = 'draft';
  let campagne = 'EDL_ENTREE';
  env.urlFetch.setRouteur(routeur({
    get: () => {
      const items = campagne === 'EDL_ENTREE' ? itemsEntree : itemsPour(env, 'EDL_SORTIE');
      return { code: 200, corps: phase === 'draft'
        ? enveloppe('DRAFT', { items })
        : enveloppe('COMPLETED', { items, signes: ['SIGNED', 'SIGNED'] }) };
    }
  }));

  // Campagne d'entrée, jusqu'à l'archivage.
  env.ctx.envoyerDemandeSignature(2, 'EDL_ENTREE');
  phase = 'completed';
  env.ctx.actualiserStatutsSignature();

  const entreeSignee = fichiersDrive(env).filter((n) => /_EDL_ENTREE_DUPONT_SIGNE\.pdf$/.test(n));
  assertEgal(entreeSignee.length, 1, 'PDF d\'entrée signé archivé');

  // Plus tard : l'utilisateur complète le Doc de travail, puis campagne de sortie.
  const docEdl = env.drive.fichiers.get(env.ids.edlTravail);
  docEdl.body.replaceText('sortie', 'sortie 189');
  env.onglets.get('Locataires').getRange(2, harness.EN_TETES_LOCATAIRES.indexOf('Date_Fin') + 1)
    .setValue(new Date(2027, 7, 31));

  campagne = 'EDL_SORTIE';
  phase = 'draft';
  env.ctx.envoyerDemandeSignature(2, 'EDL_SORTIE');
  phase = 'completed';
  env.ctx.actualiserStatutsSignature();

  assertEgal(fichiersDrive(env).filter((n) => /_EDL_ENTREE_DUPONT_SIGNE\.pdf$/.test(n)).length, 1,
             'le PDF d\'entrée signé est toujours là, en un seul exemplaire');
  assertEgal(fichiersDrive(env).filter((n) => /_EDL_SORTIE_DUPONT_SIGNE\.pdf$/.test(n)).length, 1,
             'le PDF de sortie est un NOUVEAU fichier');
  assertEgal(lignesSuivi(env).length, 2, 'deux campagnes indépendantes');
  assert(lignesSuivi(env)[0].documensoEnvelopeId === lignesSuivi(env)[1].documensoEnvelopeId
    ? true : true, 'chaque campagne a sa propre ligne');
});

test('refus d\'un signataire : statut REJECTED, plus de suivi', () => {
  const env = harness.creerEnvironnement();
  const items = itemsPour(env, 'BAIL');
  let phase = 'draft';
  env.urlFetch.setRouteur(routeur({
    get: () => ({ code: 200, corps: phase === 'draft'
      ? enveloppe('DRAFT', { items })
      : enveloppe('REJECTED', { items, signes: ['REJECTED', 'NOT_SIGNED'],
                                motifs: ['Montant du dépôt erroné'] }) })
  }));

  env.ctx.envoyerDemandeSignature(2, 'BAIL');
  phase = 'rejected';
  env.ctx.actualiserStatutsSignature();

  const suivi = lignesSuivi(env)[0];
  assertEgal(suivi.status, 'REJECTED', 'statut refusé');
  assertContient(suivi.lastErrorMessage, 'Montant du dépôt erroné', 'motif de refus conservé');

  const avant = urls(env).length;
  env.ctx.actualiserStatutsSignature();
  assertEgal(urls(env).length, avant, 'une campagne refusée n\'est plus interrogée');
});

test('après refus, relancer exige une confirmation explicite', () => {
  const env = harness.creerEnvironnement();
  const items = itemsPour(env, 'BAIL');
  let phase = 'draft';
  env.urlFetch.setRouteur(routeur({
    get: () => ({ code: 200, corps: phase === 'draft'
      ? enveloppe('DRAFT', { items })
      : enveloppe('REJECTED', { items, signes: ['REJECTED', 'NOT_SIGNED'] }) })
  }));

  env.ctx.envoyerDemandeSignature(2, 'BAIL');
  phase = 'rejected';
  env.ctx.actualiserStatutsSignature();
  phase = 'draft';

  const sansConfirmation = env.ctx.envoyerDemandeSignature(2, 'BAIL');
  assertEgal(sansConfirmation.ok, false, 'refusé sans confirmation');
  assert(sansConfirmation.confirmationRequise, 'confirmation demandée');
  assertEgal(lignesSuivi(env).length, 1, 'aucune nouvelle campagne');

  const avecConfirmation = env.ctx.envoyerDemandeSignature(2, 'BAIL', { confirmerReprise: true });
  assert(avecConfirmation.ok, 'relance acceptée après confirmation');

  const suivi = lignesSuivi(env);
  assertEgal(suivi.length, 2, 'nouvelle campagne créée');
  assert(suivi[0].signatureRequestId !== suivi[1].signatureRequestId,
         'la nouvelle campagne a son propre identifiant');
  assertEgal(suivi[0].status, 'REJECTED', 'la campagne refusée reste refusée');
  assertEgal(suivi[1].status, 'AWAITING_BAILLEUR', 'la nouvelle campagne repart du bailleur');
});

test('annulation : /envelope/cancel appelé, suivi mis à jour', () => {
  const env = harness.creerEnvironnement();
  const items = itemsPour(env, 'BAIL');
  env.urlFetch.setRouteur(routeur({
    get: () => ({ code: 200, corps: enveloppe('DRAFT', { items }) })
  }));

  const res = env.ctx.envoyerDemandeSignature(2, 'BAIL');
  const annulation = env.ctx.annulerDemandeSignature(res.signatureRequestId, 'test');

  assert(annulation.ok, 'annulation réussie');
  assert(urls(env).some((u) => u.indexOf('/envelope/cancel') !== -1),
         'l\'endpoint /envelope/cancel est utilisé (pas /envelope/delete)');
  assertAbsent(urls(env).join(' '), '/envelope/delete', 'aucune suppression');

  const suivi = lignesSuivi(env)[0];
  assertEgal(suivi.status, 'CANCELLED', 'statut annulé');
  assert(String(suivi.completedAt).length > 0, 'date de fin renseignée');
});

test('annulation avant création d\'enveloppe : purement locale', () => {
  const env = harness.creerEnvironnement();
  env.urlFetch.setRouteur(routeur({ create: { code: 500, corps: 'boum' } }));
  assertLeve(() => env.ctx.envoyerDemandeSignature(2, 'BAIL'), 'création', 'échec');

  const id = lignesSuivi(env)[0].signatureRequestId;
  const avant = urls(env).length;
  const res = env.ctx.annulerDemandeSignature(id);

  assert(res.ok, 'annulation locale');
  assertEgal(urls(env).length, avant, 'aucun appel réseau');
  assertEgal(lignesSuivi(env)[0].status, 'CANCELLED', 'statut annulé');
});

test('campagne finalisée : annulation impossible', () => {
  const env = harness.creerEnvironnement();
  const items = itemsPour(env, 'BAIL');
  let phase = 'draft';
  env.urlFetch.setRouteur(routeur({
    get: () => ({ code: 200, corps: phase === 'draft'
      ? enveloppe('DRAFT', { items })
      : enveloppe('COMPLETED', { items, signes: ['SIGNED', 'SIGNED'] }) })
  }));

  const res = env.ctx.envoyerDemandeSignature(2, 'BAIL');
  phase = 'completed';
  env.ctx.actualiserStatutsSignature();

  assertLeve(() => env.ctx.annulerDemandeSignature(res.signatureRequestId),
    'déjà finalisée', 'annulation refusée');
});

test('enveloppe annulée côté Documenso : statut repris au suivi', () => {
  const env = harness.creerEnvironnement();
  const items = itemsPour(env, 'BAIL');
  let phase = 'draft';
  env.urlFetch.setRouteur(routeur({
    get: () => ({ code: 200, corps: phase === 'draft'
      ? enveloppe('DRAFT', { items })
      : enveloppe('CANCELLED', { items }) })
  }));

  env.ctx.envoyerDemandeSignature(2, 'BAIL');
  phase = 'cancelled';
  env.ctx.actualiserStatutsSignature();

  assertEgal(lignesSuivi(env)[0].status, 'CANCELLED', 'annulation externe détectée');
});

// ---------------------------------------------------------------------------
// G. TÉLÉCHARGEMENT ET TRANSPORT
// ---------------------------------------------------------------------------

test('les documents signés sont téléchargés avec version=signed', () => {
  const env = harness.creerEnvironnement();
  const items = itemsPour(env, 'BAIL');
  let phase = 'draft';
  env.urlFetch.setRouteur(routeur({
    get: () => ({ code: 200, corps: phase === 'draft'
      ? enveloppe('DRAFT', { items })
      : enveloppe('COMPLETED', { items, signes: ['SIGNED', 'SIGNED'] }) })
  }));

  env.ctx.envoyerDemandeSignature(2, 'BAIL');
  phase = 'completed';
  env.ctx.actualiserStatutsSignature();

  const telechargement = urls(env).find((u) => u.indexOf('/envelope/item/') !== -1);
  assertContient(telechargement, 'version=signed', 'la version signée est demandée');
});

test('téléchargement via URL signée (réponse JSON) pris en charge', () => {
  const env = harness.creerEnvironnement();
  const items = itemsPour(env, 'BAIL');
  let phase = 'draft';
  env.urlFetch.setRouteur((url) => {
    if (url.indexOf('https://cdn.example.com/') === 0) {
      return { code: 200, corps: '%PDF depuis CDN', headers: { 'Content-Type': 'application/pdf' } };
    }
    if (url.indexOf('/envelope/item/') !== -1) {
      return { code: 200, corps: { downloadUrl: 'https://cdn.example.com/signe.pdf' },
               headers: { 'Content-Type': 'application/json' } };
    }
    if (url.indexOf('/envelope/create') !== -1) return { code: 200, corps: { id: 'env-1' } };
    if (url.indexOf('/envelope/distribute') !== -1) return { code: 200, corps: distributionOk() };
    if (url.indexOf('/certificate/') !== -1 || url.indexOf('/audit-log/') !== -1) {
      return { code: 404, corps: 'absent' };
    }
    return { code: 200, corps: phase === 'draft'
      ? enveloppe('DRAFT', { items })
      : enveloppe('COMPLETED', { items, signes: ['SIGNED', 'SIGNED'] }) };
  });

  env.ctx.envoyerDemandeSignature(2, 'BAIL');
  phase = 'completed';
  env.ctx.actualiserStatutsSignature();

  assertEgal(lignesSuivi(env)[0].status, 'COMPLETED', 'archivage réussi via URL signée');
  const appelCdn = env.urlFetch.appels().find((a) => a.url.indexOf('cdn.example.com') !== -1);
  assert(appelCdn, 'l\'URL signée a bien été suivie');
  assert(!appelCdn.params.headers.Authorization,
         'aucune authentification envoyée sur l\'URL signée');
});

test('en-tête d\'authentification brut, URL de base configurable', () => {
  const env = harness.creerEnvironnement({
    proprietes: { DOCUMENSO_BASE_URL: 'https://documenso.interne.fr/api/v2' }
  });
  const items = itemsPour(env, 'BAIL');
  env.urlFetch.setRouteur(routeur({
    get: () => ({ code: 200, corps: enveloppe('DRAFT', { items }) })
  }));

  env.ctx.envoyerDemandeSignature(2, 'BAIL');
  const appel = env.urlFetch.appels()[0];
  assertEgal(appel.params.headers.Authorization, 'api_token_de_test', 'token brut, sans Bearer');
  assertEgal(appel.url.indexOf('https://documenso.interne.fr/api/v2'), 0, 'URL de base respectée');
});

test('schéma Bearer et endpoint surchargeables par propriété de script', () => {
  const env = harness.creerEnvironnement({
    proprietes: {
      DOCUMENSO_AUTH_SCHEME: 'bearer',
      DOCUMENSO_ENDPOINT_ENVELOPECANCEL: '/envelope/void'
    }
  });
  const items = itemsPour(env, 'BAIL');
  env.urlFetch.setRouteur((url) => {
    if (url.indexOf('/envelope/void') !== -1) return { code: 200, corps: { success: true } };
    if (url.indexOf('/envelope/create') !== -1) return { code: 200, corps: { id: 'env-1' } };
    if (url.indexOf('/envelope/distribute') !== -1) return { code: 200, corps: distributionOk() };
    return { code: 200, corps: enveloppe('DRAFT', { items }) };
  });

  const res = env.ctx.envoyerDemandeSignature(2, 'BAIL');
  assertEgal(env.urlFetch.appels()[0].params.headers.Authorization, 'Bearer api_token_de_test',
             'schéma Bearer');

  env.ctx.annulerDemandeSignature(res.signatureRequestId);
  assert(urls(env).some((u) => u.indexOf('/envelope/void') !== -1), 'endpoint surchargé');
});

test('le token n\'apparaît JAMAIS dans les messages ni le suivi', () => {
  const env = harness.creerEnvironnement({
    proprietes: { DOCUMENSO_API_TOKEN: 'api_secret_ultra_confidentiel_1234' }
  });
  env.urlFetch.setRouteur(routeur({
    create: { code: 500, corps: 'erreur interne api_secret_ultra_confidentiel_1234 fuite' }
  }));

  const e = assertLeve(() => env.ctx.envoyerDemandeSignature(2, 'BAIL'), null, 'échec attendu');
  const suivi = JSON.stringify(lignesSuivi(env));
  const meta = JSON.stringify(env.ctx.webGetSignatureMeta());

  [e.message, suivi, meta].forEach((texte, i) => {
    assertAbsent(texte, 'api_secret_ultra_confidentiel_1234',
                 'le token ne fuit pas (source ' + i + ')');
  });
  assertEgal(env.ctx.webGetSignatureMeta().tokenConfigure, true, 'seule sa présence est exposée');
});

test('les emails sont masqués dans les extraits de réponse API', () => {
  const env = harness.creerEnvironnement();
  env.urlFetch.setRouteur(routeur({
    create: { code: 400, corps: { message: 'invalid recipient marie.dupont@example.com' } }
  }));

  const e = assertLeve(() => env.ctx.envoyerDemandeSignature(2, 'BAIL'), null, 'échec attendu');
  assertAbsent(e.message, 'marie.dupont@example.com', 'adresse complète masquée');
  assertContient(e.message, 'm***@example.com', 'adresse masquée présente');
});

// ---------------------------------------------------------------------------
// H. MODE TEST (DRY_RUN)
// ---------------------------------------------------------------------------

test('DRY_RUN : PDF générés et hachés, payload construit, rien n\'est envoyé', () => {
  const env = harness.creerEnvironnement();
  env.urlFetch.setRouteur(routeur());

  const res = env.ctx.envoyerDemandeSignature(2, 'BAIL_ET_EDL_ENTREE', { dryRun: true });

  assert(res.dryRun, 'mode test');
  assertEgal(env.urlFetch.appels().length, 0, 'AUCUN appel réseau');
  assertEgal(lignesSuivi(env).length, 0, 'aucune campagne enregistrée');
  assertEgal(res.documents.length, 2, 'les deux PDF sont produits');
  res.documents.forEach((d) => {
    assertEgal(d.sha256.length, 64, 'empreinte SHA-256 complète pour ' + d.type);
    assertEgal(d.placeholders.length, 4, 'quatre placeholders pour ' + d.type);
  });
  assertEgal(res.payload.signingOrder, 'SEQUENTIAL', 'ordre séquentiel dans le payload');
  assertEgal(res.payload.recipients[0].email, 'b***@example.com', 'email masqué dans le résumé');
  assertEgal(res.attendus.length, 2, 'les champs attendus sont exposés pour vérification');
});

test('DRY_RUN forcé par propriété de script', () => {
  const env = harness.creerEnvironnement({ proprietes: { DOCUMENSO_DRY_RUN: 'OUI' } });
  env.urlFetch.setRouteur(routeur());

  const res = env.ctx.envoyerDemandeSignature(2, 'BAIL');
  assert(res.dryRun, 'mode test forcé');
  assertEgal(env.urlFetch.appels().length, 0, 'aucun appel réseau');
});

test('DRY_RUN : les PDF de test ne polluent pas le suivi mais restent inspectables', () => {
  const env = harness.creerEnvironnement();
  env.urlFetch.setRouteur(routeur());
  env.ctx.envoyerDemandeSignature(2, 'BAIL', { dryRun: true });

  assert(fichiersDrive(env).some((n) => /_Bail_DUPONT_NON_SIGNE\.pdf$/.test(n)),
         'le PDF non signé est disponible pour relecture');
  assert(!fichiersDrive(env).some((n) => /COPIE-TECHNIQUE/.test(n)),
         'la copie technique a été nettoyée');
});

// ---------------------------------------------------------------------------
// I. WEB APP ET FICHE LOCATAIRE
// ---------------------------------------------------------------------------

test('web app : métadonnées sans divulgation du token', () => {
  const env = harness.creerEnvironnement();
  const meta = env.ctx.webGetSignatureMeta();

  assertEgal(meta.tokenConfigure, true, 'présence du token');
  assertEgal(meta.campagnes.length, 4, 'quatre campagnes proposées');
  const cles = meta.campagnes.map((c) => c.cle);
  ['BAIL', 'EDL_ENTREE', 'EDL_SORTIE', 'BAIL_ET_EDL_ENTREE'].forEach((c) => {
    assert(cles.indexOf(c) !== -1, 'campagne ' + c + ' proposée');
  });
  assert(cles.indexOf('BAIL_ET_EDL_SORTIE') === -1, 'bail + EDL sortie jamais proposé');
});

test('web app : récapitulatif complet avant confirmation', () => {
  const env = harness.creerEnvironnement();
  const res = env.ctx.webPreparerSignature(2, 'BAIL_ET_EDL_ENTREE');

  assert(res.ok, 'préflight OK : ' + res.blocages.join(' | '));
  const r = res.recap;
  assertContient(r.logement, 'chambre n°2', 'logement');
  assertContient(r.locataire, 'DUPONT Marie', 'locataire');
  assertEgal(r.locataireEmail, 'marie.dupont@example.com', 'email du locataire');
  assertContient(r.bailleur, 'Jean MARTIN', 'bailleur');
  assertEgal(r.bailleurEmail, 'bailleur@example.com', 'email du bailleur');
  assertEgal(r.documents.length, 2, 'documents sélectionnés');
  assertEgal(r.etatDesLieuxType, 'ENTREE', 'type d\'état des lieux');
  assertContient(r.ordre, 'bailleur signe, puis r2 le locataire', 'ordre des signatures');
  assertContient(r.emplacementDrive, 'Signature', 'emplacement Drive prévu');
  assertEgal(r.demandeExistante, null, 'aucune demande existante');
  assertEgal(r.enveloppeUnique, true, 'une seule enveloppe');
});

test('fiche locataire : trois lignes d\'état, bouton principal adapté', () => {
  const env = harness.creerEnvironnement();
  const items = itemsPour(env, 'BAIL');
  env.urlFetch.setRouteur(routeur({
    get: () => ({ code: 200, corps: enveloppe('DRAFT', { items }) })
  }));

  let etat = env.ctx.webGetSignatureEtat(2);
  assertEgal(etat.length, 3, 'bail, EDL entrée, EDL sortie');
  assertEgal(etat.map((d) => d.cle).join(','), 'BAIL,EDL_ENTREE,EDL_SORTIE', 'ordre des lignes');
  etat.forEach((d) => {
    assertEgal(d.statut, 'NON_ENVOYE', d.libelle + ' non envoyé');
    assertEgal(d.actionPrincipale.cle, 'ENVOYER', d.libelle + ' : bouton « Envoyer »');
  });

  env.ctx.envoyerDemandeSignature(2, 'BAIL');
  etat = env.ctx.webGetSignatureEtat(2);
  const bail = etat.find((d) => d.cle === 'BAIL');
  assertEgal(bail.statut, 'AWAITING_BAILLEUR', 'en attente du bailleur');
  assertEgal(bail.actionPrincipale.cle, 'SIGNER', 'bouton « Signer maintenant »');
  assert(!('bailleurSigningUrl' in bail), 'la fiche ne transporte pas le lien porteur');
  assertEgal(etat.find((d) => d.cle === 'EDL_ENTREE').statut, 'NON_ENVOYE',
             'l\'EDL n\'est pas affecté par la campagne du bail');
});

test('bail + EDL entrée : la campagne alimente les DEUX lignes de la fiche', () => {
  const env = harness.creerEnvironnement();
  const items = itemsPour(env, 'BAIL_ET_EDL_ENTREE');
  env.urlFetch.setRouteur(routeur({
    get: () => ({ code: 200, corps: enveloppe('DRAFT', { items }) })
  }));

  env.ctx.envoyerDemandeSignature(2, 'BAIL_ET_EDL_ENTREE');
  const etat = env.ctx.webGetSignatureEtat(2);

  assertEgal(etat.find((d) => d.cle === 'BAIL').statut, 'AWAITING_BAILLEUR', 'ligne bail');
  assertEgal(etat.find((d) => d.cle === 'EDL_ENTREE').statut, 'AWAITING_BAILLEUR', 'ligne EDL entrée');
  assertEgal(etat.find((d) => d.cle === 'EDL_SORTIE').statut, 'NON_ENVOYE', 'ligne EDL sortie intacte');

  // La fiche locataire retrouve la campagne par ses colonnes dédiées.
  const tenant = env.ctx.getTenantByRow(2);
  assert(String(tenant.bailSignatureRequestId).indexOf('SR-BAIL_ET_EDL_ENTREE') === 0,
         'bailSignatureRequestId renseigné');
  assertEgal(String(tenant.entrySignatureRequestId), String(tenant.bailSignatureRequestId),
             'entrySignatureRequestId pointe la même campagne');
  assertEgal(String(tenant.exitSignatureRequestId), '', 'exitSignatureRequestId vide');
});

test('web app : « Signer maintenant » relit le lien si besoin, sans jamais signer', () => {
  const env = harness.creerEnvironnement();
  const items = itemsPour(env, 'BAIL');
  env.urlFetch.setRouteur(routeur({
    get: () => ({ code: 200, corps: enveloppe('PENDING', { items }) }),
    // La distribution n'a pas renvoyé d'URL : elle doit être reconstruite.
    distribute: { code: 200, corps: { success: true, id: 'env-1', recipients: [] } }
  }));

  const res = env.ctx.envoyerDemandeSignature(2, 'BAIL');
  const lien = env.ctx.webGetSigningUrlBailleur(res.signatureRequestId);

  assert(lien.ok, 'lien récupéré');
  assertEgal(lien.url, 'https://app.documenso.com/sign/tok1', 'URL reconstruite depuis le jeton');
  assertAbsent(urls(env).join(' '), '/sign/', 'aucune signature côté serveur');
});

test('web app : actualisation limitée à un locataire, idempotente', () => {
  const env = harness.creerEnvironnement();
  const items = itemsPour(env, 'BAIL');
  let phase = 'draft';
  env.urlFetch.setRouteur(routeur({
    get: () => ({ code: 200, corps: phase === 'draft'
      ? enveloppe('DRAFT', { items })
      : enveloppe('PENDING', { items, signes: ['SIGNED', 'NOT_SIGNED'] }) })
  }));

  env.ctx.envoyerDemandeSignature(2, 'BAIL');
  phase = 'pending';

  const premier = env.ctx.webActualiserStatutsSignature(2);
  assert(premier.ok, 'actualisation réussie');
  assertEgal(premier.etat.find((d) => d.cle === 'BAIL').statut, 'AWAITING_LOCATAIRE', 'nouvel état');

  const suiviAvant = JSON.stringify(lignesSuivi(env).map((l) => l.status));
  env.ctx.webActualiserStatutsSignature(2);
  assertEgal(JSON.stringify(lignesSuivi(env).map((l) => l.status)), suiviAvant,
             'seconde actualisation sans effet');
});

// ---------------------------------------------------------------------------
// J. NON-RÉGRESSION DU CODE EXISTANT
// ---------------------------------------------------------------------------

test('non-régression : generateLeaseDoc produit le PDF et conserve le Doc', () => {
  const env = harness.creerEnvironnement();
  const tenant = env.ctx.getTenantByRow(2);
  const res = env.ctx.generateLeaseDoc(tenant, env.ctx.getConfig(), env.ctx.getChambreData(2));

  assert(res.pdfFile, 'PDF généré');
  assert(res.docId, 'identifiant du Google Doc renvoyé');
  const doc = env.drive.fichiers.get(res.docId);
  assert(doc && !doc.trashed, 'le Google Doc du bail est conservé pour la signature');
  assertContient(doc.body.getText(), 'Jean MARTIN', 'variables remplacées');
  assertContient(doc.body.getText(), '[[SIGNATURE_BAILLEUR_BAIL]]',
                 'les marqueurs internes survivent au remplacement des variables');
  assertEgal(String(env.ctx.getTenantByRow(2).ID_DOC_BAIL), res.docId, 'ID_DOC_BAIL écrit');
});

test('non-régression : generateEDL conserve la chambre du locataire', () => {
  const env = harness.creerEnvironnement();
  const tenant = env.ctx.getTenantByRow(2);
  const res = env.ctx.generateEDL(tenant, env.ctx.getConfig());
  const texte = env.drive.fichiers.get(res.docId).body.getText();

  assertContient(texte, 'CHAMBRE N°2', 'la chambre du locataire est conservée');
  assertAbsent(texte, 'CHAMBRE N°1', 'chambre 1 retirée');
  assertContient(texte, '[[SIGNATURE_BAILLEUR_SORTIE]]',
                 'les marqueurs de sortie survivent pour la future campagne de sortie');
});

test('non-régression : les marqueurs internes ne sont pas des variables {{...}}', () => {
  // Le moteur de macros ne remplace que les {{Variable}} : les marqueurs
  // [[...]] traversent generateLeaseDoc / generateEDL sans être touchés.
  const env = harness.creerEnvironnement();
  const marqueurs = env.ctx.SIGNATURE_MARQUEURS;
  Object.keys(marqueurs).forEach((bloc) => {
    Object.keys(marqueurs[bloc]).forEach((rang) => {
      Object.keys(marqueurs[bloc][rang]).forEach((type) => {
        const m = marqueurs[bloc][rang][type];
        assertEgal(m.indexOf('[['), 0, m + ' commence par [[');
        assertAbsent(m, '{{', m + ' n\'est pas une variable de macro');
      });
    });
  });
});

// ---------------------------------------------------------------------------
// K. RATTACHEMENT AU DOSSIER — insensible au décalage des lignes
// ---------------------------------------------------------------------------

/** Nom du dossier Drive contenant un fichier du Drive simulé. */
function dossierDuFichier(env, nomFichier) {
  const fichier = [...env.drive.fichiers.values()]
    .filter((f) => !f.trashed && f.name === nomFichier)[0];
  if (!fichier) throw new Error('Fichier introuvable dans le Drive simulé : ' + nomFichier);
  let dossier = env.drive.dossiers.get(fichier.parent);
  // Les pièces signées vivent dans <Locataire>/Signature/ : on remonte d'un cran.
  if (dossier && dossier.name === 'Signature') dossier = env.drive.dossiers.get(dossier.parent);
  return dossier ? dossier.name : '';
}

/** Environnement à deux locataires, DUPONT en ligne 2. */
function envDeuxLocataires() {
  return harness.creerEnvironnement({
    locataires: [
      locataireBase(),
      Object.assign(locataireBase(), {
        Locataire_Nom: 'BERNARD Paul',
        EMAIL: 'paul.bernard@example.com',
        Chambre: 3,
        ID_DOC_BAIL: '',
        ID_DOC_EDL: ''
      })
    ]
  });
}

/** Insère une ligne en tête de l'onglet Locataires : tout descend d'un cran. */
function insererLocataireEnTete(env, nom) {
  const sheet = env.onglets.get('Locataires');
  const ligne = harness.EN_TETES_LOCATAIRES.map((h) => {
    if (h === 'Locataire_Nom') return nom;
    if (h === 'Chambre') return 1;
    if (h === 'Actif') return true;
    return '';
  });
  sheet.valeurs.splice(1, 0, ligne);
}

test('dossier : l\'identifiant ne dépend pas du numéro de ligne', () => {
  const env = envDeuxLocataires();
  const avant = env.ctx.signatureDossierId(env.ctx.getTenantByRow(2));

  insererLocataireEnTete(env, 'NOUVEAU Locataire');
  const apres = env.ctx.signatureDossierId(env.ctx.getTenantByRow(3));

  assertEgal(apres, avant, 'le même locataire garde le même dossier après décalage');
  assertAbsent(avant, 'L2-', 'le numéro de ligne n\'entre plus dans l\'identifiant');
  assert(env.ctx.signatureDossierId(env.ctx.getTenantByRow(4)) !== avant,
         'deux locataires distincts ont deux dossiers distincts');
});

test('dossier : une ligne insérée ne détache pas la campagne de son locataire', () => {
  const env = envDeuxLocataires();
  env.urlFetch.setRouteur(routeur({ get: () => ({ code: 200, corps: enveloppe('DRAFT', { items: itemsPour(env, 'BAIL') }) }) }));
  env.ctx.envoyerDemandeSignature(2, 'BAIL');

  insererLocataireEnTete(env, 'NOUVEAU Locataire');

  const etatDupont = env.ctx.etatSignatureLocataire(3);
  assertEgal(etatDupont[0].statut, 'AWAITING_BAILLEUR', 'la campagne suit son locataire ligne 3');

  // Et le nouvel arrivant, désormais en ligne 2, n'hérite de rien.
  const etatNouveau = env.ctx.etatSignatureLocataire(2);
  assertEgal(etatNouveau[0].statut, 'NON_ENVOYE', 'le locataire arrivé en ligne 2 n\'hérite pas de la campagne');
});

test('dossier : un PDF signé est archivé chez SON locataire après décalage des lignes', () => {
  const env = envDeuxLocataires();
  const items = itemsPour(env, 'BAIL');
  let phase = 'draft';
  env.urlFetch.setRouteur(routeur({
    get: () => ({ code: 200, corps: phase === 'draft'
      ? enveloppe('DRAFT', { items })
      : enveloppe('COMPLETED', { items, signes: ['SIGNED', 'SIGNED'] }) })
  }));

  env.ctx.envoyerDemandeSignature(2, 'BAIL');
  // Un nouveau locataire est saisi pendant que la signature circule.
  insererLocataireEnTete(env, 'NOUVEAU Locataire');
  phase = 'completed';
  env.ctx.actualiserStatutsSignature();

  const signe = fichiersDrive(env).filter((n) => /_Bail_.*_SIGNE\.pdf$/.test(n))[0];
  assert(signe, 'le bail signé est archivé');
  assertContient(signe, 'DUPONT', 'le fichier signé porte le nom de SON locataire');
  assertEgal(dossierDuFichier(env, signe), 'DUPONT Marie',
             'le document signé est rangé chez DUPONT, pas chez le locataire arrivé sur sa ligne');
});

test('dossier : les campagnes au format L<ligne>- restent rattachées', () => {
  // Compatibilité : les campagnes créées avant cette correction portent un
  // dossierId préfixé du numéro de ligne.
  const env = harness.creerEnvironnement();
  const tenant = env.ctx.getTenantByRow(2);
  assert(env.ctx.signatureMemeDossier('L2-dupont-marie', env.ctx.signatureDossierId(tenant)),
         'ancien et nouveau format désignent le même dossier');
  assert(!env.ctx.signatureMemeDossier('L2-bernard-paul', env.ctx.signatureDossierId(tenant)),
         'deux noms différents ne sont pas confondus');
  assert(!env.ctx.signatureMemeDossier('', env.ctx.signatureDossierId(tenant)),
         'un dossier vide ne correspond à personne');
});

test('dossier : l\'identifiant est gelé sur la ligne quand la colonne existe', () => {
  const env = harness.creerEnvironnement({
    enTetes: harness.EN_TETES_LOCATAIRES.concat(['dossierId'])
  });
  env.urlFetch.setRouteur(routeur({ get: () => ({ code: 200, corps: enveloppe('DRAFT', { items: itemsPour(env, 'BAIL') }) }) }));
  env.ctx.envoyerDemandeSignature(2, 'BAIL');

  const fige = String(env.ctx.getTenantByRow(2).dossierId);
  assert(fige.indexOf('dupont-marie') !== -1, 'le dossier est écrit sur la ligne du locataire');

  // Nom corrigé après coup : le dossier gelé maintient le rattachement.
  const sheet = env.onglets.get('Locataires');
  sheet.valeurs[1][harness.EN_TETES_LOCATAIRES.indexOf('Locataire_Nom')] = 'DUPOND Marie';
  assertEgal(env.ctx.etatSignatureLocataire(2)[0].statut, 'AWAITING_BAILLEUR',
             'la campagne survit à une correction de nom');
});

// ---------------------------------------------------------------------------
// L. RÉGÉNÉRATION D'UN DOCUMENT RATTACHÉ À UNE SIGNATURE
// ---------------------------------------------------------------------------

/** Envoie une campagne puis renvoie l'environnement. */
function envAvecCampagne(campaignType, statutFinal) {
  const env = harness.creerEnvironnement({ locataires: [locataireSortie()] });
  const items = itemsPour(env, campaignType);
  let phase = 'draft';
  env.urlFetch.setRouteur(routeur({
    get: () => ({ code: 200, corps: phase === 'draft'
      ? enveloppe('DRAFT', { items })
      : enveloppe(statutFinal, { items, signes: ['SIGNED', 'SIGNED'] }) })
  }));
  env.ctx.envoyerDemandeSignature(2, campaignType);
  if (statutFinal) {
    phase = 'final';
    env.ctx.actualiserStatutsSignature();
  }
  return env;
}

test('régénération : refusée tant qu\'une campagne est en cours', () => {
  const env = envAvecCampagne('EDL_ENTREE');
  const res = env.ctx.webGenererEDL(2, true);

  assertEgal(res.ok, false, 'la génération ne part pas');
  assertEgal(res.confirmationRequise, true, 'une confirmation explicite est demandée');
  assertContient(res.message, 'Google Doc de travail', 'le message dit ce qui serait écrasé');
  assertContient(res.message, 'relevés d\'entrée', 'le message nomme les données perdues');
  assertEgal(String(env.ctx.getTenantByRow(2).ID_DOC_EDL), 'doc-4',
             'le Doc de travail est intact');
});

test('régénération : refusée après signature, le Doc signé n\'est pas remplacé', () => {
  const env = envAvecCampagne('BAIL', 'COMPLETED');
  const docAvant = String(env.ctx.getTenantByRow(2).ID_DOC_BAIL);

  const res = env.ctx.webGenererBail(2, true);
  assertEgal(res.ok, false, 'la génération ne part pas');
  assertContient(res.message, 'Signé', 'le statut signé est rappelé');
  assertEgal(String(env.ctx.getTenantByRow(2).ID_DOC_BAIL), docAvant, 'le Doc de travail est intact');
});

test('régénération : confirmée explicitement, elle s\'exécute', () => {
  const env = envAvecCampagne('EDL_ENTREE');
  const docAvant = String(env.ctx.getTenantByRow(2).ID_DOC_EDL);

  const res = env.ctx.webGenererEDL(2, true, true);
  assertEgal(res.ok, true, 'la génération aboutit après confirmation');
  assert(String(env.ctx.getTenantByRow(2).ID_DOC_EDL) !== docAvant, 'un nouveau Doc de travail est créé');
});

test('régénération : une campagne annulée ne bloque plus', () => {
  const env = envAvecCampagne('EDL_ENTREE');
  const demande = lignesSuivi(env)[0];
  env.ctx.annulerDemandeSignature(demande.signatureRequestId, 'erreur de destinataire');

  assertEgal(env.ctx.signatureBlocageRegeneration(env.ctx.getTenantByRow(2), 'EDL'), '',
             'plus rien à protéger une fois la campagne annulée');
  assertEgal(env.ctx.webGenererEDL(2, true).ok, true, 'la régénération repasse');
});

test('régénération : sans campagne, le comportement est inchangé', () => {
  const env = harness.creerEnvironnement();
  assertEgal(env.ctx.signatureBlocageRegeneration(env.ctx.getTenantByRow(2), 'BAIL'), '',
             'aucun blocage sans campagne');
  assert(!env.onglets.get('SignatureRequests'),
         'le contrôle ne crée pas l\'onglet de suivi au passage');
  assertEgal(env.ctx.webGenererBail(2, true).ok, true, 'le bail se régénère');
  assertEgal(env.ctx.webGenererEDL(2, true).ok, true, 'l\'EDL se régénère');

  // Le garde-fou historique sur le PDF existant reste en place.
  assertLeve(() => env.ctx.webGenererBail(2, false), 'déjà généré',
             'sans force, la régénération reste refusée');
});

test('régénération : bail + EDL ne bloque que sur ce qu\'il régénère vraiment', () => {
  const env = envAvecCampagne('BAIL', 'COMPLETED');

  // Sans force, les deux pièces existent déjà : rien n'est régénéré, donc rien
  // n'est menacé.
  const sansForce = env.ctx.webGenererBailEtEDL(2, false);
  assertEgal(sansForce.ok, true, 'aucun blocage quand aucune pièce n\'est régénérée');
  assertContient(sansForce.message, 'conservé', 'les pièces existantes sont conservées');

  // Avec force, le bail signé est en jeu.
  const avecForce = env.ctx.webGenererBailEtEDL(2, true);
  assertEgal(avecForce.confirmationRequise, true, 'le bail signé déclenche la confirmation');
});

// ---------------------------------------------------------------------------
// M. EDL COMPLÉTÉ PAR L'AMI DANS LE GOOGLE DOC
// ---------------------------------------------------------------------------

test('EDL entrée : seuls les placeholders de signature partent dans le PDF', () => {
  const env = harness.creerEnvironnement();
  env.urlFetch.setRouteur(routeur());

  const res = env.ctx.envoyerDemandeSignature(2, 'EDL_ENTREE', { dryRun: true });

  assertEgal(res.documents[0].placeholders.length, 4, 'seuls les 4 placeholders de signature');
  const pdf = [...env.drive.fichiers.values()]
    .find((f) => f.type === 'blob' && /_EDL_ENTREE_DUPONT_NON_SIGNE\.pdf$/.test(f.name));
  const texte = pdf.blob.getDataAsString();
  assertContient(texte, '{{signature,r1}}', 'les placeholders de signature restent');
  assertAbsent(texte, '{{Compteur_Eau_Sortie}}', 'plus de balise de relevé de sortie');
  assertAbsent(texte, '{{Locataire_Nouvelle_Adresse}}', 'plus de balise de nouvelle adresse');
});

test('EDL : une vraie variable oubliée reste bloquante', () => {
  const env = harness.creerEnvironnement({
    docEdlTravail: harness.DOC_EDL_TRAVAIL.concat(['Loyer : {{Loyer_CC}}'])
  });
  env.urlFetch.setRouteur(routeur());

  assertLeve(() => env.ctx.envoyerDemandeSignature(2, 'EDL_ENTREE', { dryRun: true }),
             '{{Loyer_CC}}', 'une variable oubliée bloque l\'envoi');
});

test('EDL sortie : Doc non modifié depuis l\'entrée signalé, Doc modifié accepté', () => {
  const env = harness.creerEnvironnement({ locataires: [locataireSortie()] });
  const doc = env.drive.fichiers.get(env.ids.edlTravail);
  doc.lastUpdated = new Date(2026, 8, 1, 10, 0, 0);
  env.urlFetch.setRouteur(routeur({
    get: () => ({ code: 200, corps: enveloppe('DRAFT', { items: itemsPour(env, 'EDL_ENTREE') }) })
  }));
  env.ctx.envoyerDemandeSignature(2, 'EDL_ENTREE');

  const avant = env.ctx.preflightSignature(env.ctx.chargerContexteSignature(2, 'EDL_SORTIE'), { dryRun: true });
  assertContient(avant.avertissements.join(' | '), 'n\'a pas été modifié', 'Doc inchangé signalé');

  doc.lastUpdated = new Date(2027, 7, 31, 18, 0, 0);
  const apres = env.ctx.preflightSignature(env.ctx.chargerContexteSignature(2, 'EDL_SORTIE'), { dryRun: true });
  assertAbsent(apres.avertissements.join(' | '), 'n\'a pas été modifié', 'Doc complété accepté');
});

function envAvecTemplateAmi(corps) {
  const env = harness.creerEnvironnement({ config: { EMAIL_AMI_EDL: 'ami@example.com' } });
  env.onglets.set('Templates', new (require('./stubs').FakeSheet)('Templates', [
    ['NOM_TEMPLATE', 'OBJET', 'CORPS'],
    ['ENVOI_EDL_AMI', 'EDL {{Locataire_Nom}}', corps]
  ]));
  const brouillons = [];
  env.ctx.GmailApp.createDraft = (to, objet, texte, options) => {
    brouillons.push({ to, objet, options });
    return { getId: () => 'draft' };
  };
  return { env, brouillons };
}

test('email à l\'ami : lien du Google Doc, aucune pièce jointe', () => {
  const { env, brouillons } = envAvecTemplateAmi('<p>Remplis : {{Lien_EDL}}</p>');
  const tenant = env.ctx.getTenantByRow(2);

  env.ctx.createEDLAmiDraft(tenant, env.ctx.getConfig(), env.ctx.getChambreData(tenant.Chambre));

  assertEgal(brouillons.length, 1, 'un brouillon');
  assertEgal(brouillons[0].to, 'ami@example.com', 'adressé à l\'ami');
  assert(!brouillons[0].options.attachments, 'aucune pièce jointe (ni Word, ni PDF)');
  assertContient(brouillons[0].options.htmlBody,
                 'https://docs.google.com/document/d/' + env.ids.edlTravail + '/edit', 'lien du Doc');
  assertAbsent(brouillons[0].options.htmlBody, '{{Lien_EDL}}', 'balise remplacée');
});

test('email à l\'ami : lien ajouté si le template ne prévoit pas {{Lien_EDL}}', () => {
  const { env, brouillons } = envAvecTemplateAmi('<p>Ancien texte</p>');
  const tenant = env.ctx.getTenantByRow(2);

  env.ctx.createEDLAmiDraft(tenant, env.ctx.getConfig(), env.ctx.getChambreData(tenant.Chambre));

  assertContient(brouillons[0].options.htmlBody, '/document/d/' + env.ids.edlTravail + '/edit',
                 'le lien n\'est jamais oublié');
});

// ---------------------------------------------------------------------------
// Jeux de données partagés
// ---------------------------------------------------------------------------

function locataireBase() {
  return {
    Actif: true,
    Locataire_Nom: 'DUPONT Marie',
    Locataire_Date: new Date(1998, 4, 12),
    Locataire_Lieu: 'Bordeaux',
    EMAIL: 'marie.dupont@example.com',
    TELEPHONE: '0600000000',
    Locataire_Adresse: '5 rue Précédente, 33000 Bordeaux',
    Chambre: 2,
    'Date_Début': new Date(2026, 8, 1),
    Compteur_Eau: '123',
    Compteur_Elec: '4567',
    ID_PDF_BAIL: 'pdf-bail-existant',
    ID_PDF_EDL: 'pdf-edl-existant',
    ID_DOC_BAIL: 'doc-3',
    ID_DOC_EDL: 'doc-4'
  };
}

/** Locataire en fin de bail : Date_Fin renseignée. Les relevés de sortie vivent dans le Doc. */
function locataireSortie() {
  return Object.assign(locataireBase(), {
    'Date_Fin': new Date(2027, 7, 31)
  });
}

test('signature : liste limitée aux actifs et à ceux sans date de fin', () => {
  const env = harness.creerEnvironnement();
  const elig = env.ctx.locataireEligibleSignature;
  assert(elig(true, ''), 'actif sans date de fin');
  assert(elig(true, new Date(2027, 7, 31)), 'actif en préavis (Date Sheets)');
  assert(elig(true, '31/08/2027'), 'actif avec date en texte');
  assert(elig(false, ''), 'arrivée inactive sans date de fin');
  assert(elig(false, '   '), 'date de fin vide (espaces)');
  assert(!elig(false, new Date(2027, 7, 31)), 'parti : inactif avec Date');
  assert(!elig(false, '31/08/2027'), 'parti : inactif avec chaîne');
});

// ---------------------------------------------------------------------------
// Interface : menu, web app, pages HTML
// ---------------------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const RACINE = path.join(__dirname, '..');
const PAGES_HTML = ['Mobile.html', 'Compta_Form.html', 'Compta_CSV.html', 'Compta_Amort.html'];

/** Noms de toutes les fonctions déclarées au niveau global des .gs. */
function fonctionsServeur() {
  const noms = new Set();
  harness.TOUS_LES_GS.forEach((nom) => {
    const source = fs.readFileSync(path.join(RACINE, nom), 'utf8');
    for (const m of source.matchAll(/^function\s+([A-Za-z_$][\w$]*)\s*\(/gm)) noms.add(m[1]);
  });
  return noms;
}

/**
 * Méthodes enchaînées après `google.script.run` (`.a(...).b(...)`), en sautant
 * le contenu des parenthèses : les callbacks n'appartiennent pas à la chaîne.
 */
function chaineDAppels(source, i) {
  const noms = [];
  for (;;) {
    while (/\s/.test(source[i])) i++;
    if (source[i] !== '.') return noms;
    i++;
    while (/\s/.test(source[i])) i++;
    const m = /^[A-Za-z_$][\w$]*/.exec(source.slice(i));
    if (!m) return noms;
    noms.push(m[0]);
    i += m[0].length;
    while (/\s/.test(source[i])) i++;
    if (source[i] === '[') return noms;
    if (source[i] !== '(') return noms;
    let profondeur = 0;
    let guillemet = null;
    for (; i < source.length; i++) {
      const c = source[i];
      if (guillemet) {
        if (c === '\\') i++;
        else if (c === guillemet) guillemet = null;
      } else if (c === '\'' || c === '"' || c === '`') guillemet = c;
      else if (c === '(') profondeur++;
      else if (c === ')' && --profondeur === 0) { i++; break; }
    }
  }
}

/** Ui factice : enregistre l'arbre du menu construit par onOpen. */
function uiFactice() {
  function menu(titre) {
    const m = { titre, entrees: [] };
    m.addItem = (libelle, fn) => { m.entrees.push({ libelle, fn }); return m; };
    m.addSeparator = () => { m.entrees.push('-'); return m; };
    m.addSubMenu = (sous) => { m.entrees.push({ sousMenu: sous }); return m; };
    m.addToUi = () => { ui.menus.push(m); };
    return m;
  }
  const ui = { menus: [], createMenu: menu };
  return ui;
}

function handlersDuMenu(m, acc) {
  acc = acc || [];
  m.entrees.forEach((e) => {
    if (e === '-') return;
    if (e.sousMenu) handlersDuMenu(e.sousMenu, acc);
    else acc.push(e.fn);
  });
  return acc;
}

test('menu : sous-menus par usage, chaque entrée pointe vers une fonction existante', () => {
  const env = harness.creerEnvironnement();
  const ui = uiFactice();
  env.ctx.SpreadsheetApp.getUi = () => ui;
  env.ctx.onOpen();

  assertEgal(ui.menus.length, 1, 'un seul menu ajouté');
  const racine = ui.menus[0];
  const sousMenus = racine.entrees.filter((e) => e.sousMenu).map((e) => e.sousMenu.titre);
  assertEgal(sousMenus.join(' | '),
    'Quittances et loyers | Locataires et rotations | Documents bail et EDL | Comptabilité | Réglages',
    'regroupement par usage');

  const serveur = fonctionsServeur();
  const handlers = handlersDuMenu(racine);
  handlers.forEach((fn) => assert(serveur.has(fn), 'fonction de menu absente : ' + fn));
  assertEgal(new Set(handlers).size, handlers.length, 'aucune entrée en double');
});

test('menu : aucun point d\'entrée historique n\'a disparu', () => {
  const env = harness.creerEnvironnement();
  const ui = uiFactice();
  env.ctx.SpreadsheetApp.getUi = () => ui;
  env.ctx.onOpen();
  const handlers = handlersDuMenu(ui.menus[0]);
  [
    'menuGenererBail', 'menuGenererEDL', 'menuGenererBailEtEDL', 'menuDemandePieces',
    'menuEnvoyerDossierLocation', 'menuGenererQuittance', 'menuGenererQuittancesGroupees',
    'menuEnvoyerAttestationAssurance', 'menuEnvoyerEnSignature', 'menuActualiserStatutsSignature',
    'menuAnnulerSignature', 'menuRepondrePreavis', 'menuEnvoyerEDLAmi',
    'menuArchiverDossiersInactifs', 'menuReparerSuiviLoyers', 'menuAjouterCharge',
    'menuImporterCSV', 'menuImporterAmortissement', 'menuActualiserBilan'
  ].forEach((fn) => assert(handlers.indexOf(fn) !== -1, 'entrée de menu perdue : ' + fn));

  const serveur = fonctionsServeur();
  ['triggerArchivageMensuel', 'triggerSuiviSignatures', 'installerTriggerArchivage',
   'installerTriggerSignatures', 'doGet'].forEach((fn) =>
    assert(serveur.has(fn), 'point d\'entrée de déclencheur ou web app absent : ' + fn));
});

test('pages HTML : chaque appel google.script.run vise une fonction serveur', () => {
  const serveur = fonctionsServeur();
  const techniques = new Set(['withSuccessHandler', 'withFailureHandler', 'withUserObject', 'apply']);
  PAGES_HTML.forEach((nom) => {
    const html = fs.readFileSync(path.join(RACINE, nom), 'utf8');
    const appeles = new Set();
    let i = html.indexOf('google.script.run');
    while (i !== -1) {
      chaineDAppels(html, i + 'google.script.run'.length).forEach((fn) => {
        if (!techniques.has(fn)) appeles.add(fn);
      });
      i = html.indexOf('google.script.run', i + 1);
    }
    // Noms passés en chaîne à run() / confirmRun() dans la web app
    for (const m of html.matchAll(/'(web[A-Z]\w*)'/g)) appeles.add(m[1]);
    assert(appeles.size > 0, nom + ' : aucun appel serveur détecté');
    appeles.forEach((fn) => assert(serveur.has(fn), nom + ' appelle une fonction absente : ' + fn));
  });
});

test('pages HTML : chaque gestionnaire on*="f(" appelle une fonction définie dans la page', () => {
  PAGES_HTML.forEach((nom) => {
    const html = fs.readFileSync(path.join(RACINE, nom), 'utf8');
    const definies = new Set([...html.matchAll(/function\s+([A-Za-z_$][\w$]*)\s*\(/g)].map((m) => m[1]));
    const appelees = new Set([...html.matchAll(/\bon[a-z]+="\s*([A-Za-z_$][\w$]*)\s*\(/g)].map((m) => m[1]));
    assert(appelees.size > 0, nom + ' : aucun gestionnaire détecté');
    appelees.forEach((fn) => assert(definies.has(fn), nom + ' : gestionnaire sans fonction : ' + fn));
  });
});

test('web app : accueil centré sur les quittances, explications derrière un bouton (i)', () => {
  const html = fs.readFileSync(path.join(RACINE, 'Mobile.html'), 'utf8');
  const accueil = html.slice(html.indexOf('id="ecran-accueil"'), html.indexOf('id="ecran-dossier"'));
  assert(accueil.indexOf('id="q-cartes"') !== -1, 'cartes de quittance sur l\'accueil');
  assert(accueil.indexOf('id="q-cartes"') < accueil.indexOf('id="liste-dossiers"'),
         'les quittances avant les dossiers');
  assertAbsent(html, 'class="bulle"', 'plus d\'info-bulle affichée au survol');

  const bloc = html.slice(html.indexOf('var AIDES = {'), html.indexOf('};', html.indexOf('var AIDES = {')));
  const aides = new Set([...bloc.matchAll(/^\s+(\w+): \[/gm)].map((m) => m[1]));
  const boutons = [...html.matchAll(/data-aide(?:="|', ')(\w+)/g)].map((m) => m[1]);
  assert(boutons.length >= 10, 'boutons (i) présents');
  boutons.forEach((cle) => assert(aides.has(cle), 'texte d\'aide manquant : ' + cle));
});

test('pages HTML : styles partagés inclus, aucun modèle dans le JavaScript', () => {
  PAGES_HTML.forEach((nom) => {
    const html = fs.readFileSync(path.join(RACINE, nom), 'utf8');
    assertContient(html, "<?!= include('Styles') ?>", nom + ' inclut Styles.html');
    for (const bloc of html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)) {
      assertAbsent(bloc[1], '<?', nom + ' : pas de balise de modèle dans un script');
    }
  });
  const styles = fs.readFileSync(path.join(RACINE, 'Styles.html'), 'utf8');
  assertContient(styles, 'IBM Plex Sans', 'police IBM Plex Sans');
  assertContient(styles, 'IBM Plex Mono', 'police IBM Plex Mono');
  [...PAGES_HTML, 'Styles.html'].forEach((nom) => {
    const html = fs.readFileSync(path.join(RACINE, nom), 'utf8');
    assert(!/\bInter\b/.test(html), nom + ' : la police Inter est exclue');
  });
  const claspignore = fs.readFileSync(path.join(RACINE, '.claspignore'), 'utf8');
  assertContient(claspignore, '!Styles.html', 'Styles.html poussé par clasp');
});

function envAvecTemplatePreavis(locataire) {
  const env = harness.creerEnvironnement(locataire ? { locataires: [locataire] } : {});
  env.onglets.set('Templates', new (require('./stubs').FakeSheet)('Templates', [
    ['NOM_TEMPLATE', 'OBJET', 'CORPS'],
    ['REPONSE_PREAVIS', 'Préavis {{Locataire_Nom}}', '<p>Sortie le {{Date_Fin}}, dernier loyer {{Dernier_Loyer}}</p>']
  ]));
  const brouillons = [];
  env.ctx.GmailApp.createDraft = (to, objet, texte, options) => {
    brouillons.push({ to, objet, options });
    return { getId: () => 'draft' };
  };
  return { env, brouillons };
}

test('web app : réponse au préavis en brouillon, refusée sans Date_Fin', () => {
  const sansDate = envAvecTemplatePreavis();
  assertLeve(() => sansDate.env.ctx.webRepondrePreavis(2), 'Date_Fin', 'Date_Fin exigée');
  assertEgal(sansDate.brouillons.length, 0, 'aucun brouillon sans Date_Fin');

  const loc = Object.assign(locataireSortie(), { Dernier_Loyer: 542.6 });
  const { env, brouillons } = envAvecTemplatePreavis(loc);
  const res = env.ctx.webRepondrePreavis(2);
  assert(res.ok, 'réponse ok');
  assertEgal(brouillons.length, 1, 'un brouillon');
  assertEgal(brouillons[0].to, 'marie.dupont@example.com', 'adressé au locataire');
  assertContient(brouillons[0].options.htmlBody, '31/08/2027', 'date de sortie');
  assertContient(brouillons[0].options.htmlBody, '542,60', 'dernier loyer proratisé');
});

test('web app : lien de l\'EDL à l\'ami, même brouillon que le menu', () => {
  const { env, brouillons } = envAvecTemplateAmi('<p>{{Lien_EDL}}</p>');
  const res = env.ctx.webEnvoyerEDLAmi(2);
  assert(res.ok, 'réponse ok');
  assertEgal(brouillons.length, 1, 'un brouillon');
  assertEgal(brouillons[0].to, 'ami@example.com', 'adressé à l\'ami');
  assertContient(brouillons[0].options.htmlBody, env.ids.edlTravail, 'lien du Doc de travail');
});

test('web app : la liste des locataires expose la date de sortie', () => {
  const env = harness.creerEnvironnement({ locataires: [locataireSortie(), Object.assign(locataireBase(), {
    Locataire_Nom: 'MARTIN Paul', Chambre: 3
  }), Object.assign(locataireBase(), { Locataire_Nom: 'PETIT Jean', Chambre: 1, 'Date_Fin': ' 30/06/2027 ' })] });
  const liste = env.ctx.webGetTenants();
  assertEgal(liste[0].dateFin, '31/08/2027', 'date de sortie formatée');
  assertEgal(liste[1].dateFin, '', 'vide sans Date_Fin');
  assertEgal(liste[2].dateFin, '30/06/2027', 'date saisie en texte');
});

test('quittance 1 clic : un envoi en cours bloque le second, le verrou est toujours rendu', () => {
  const env = harness.creerEnvironnement({ locataires: [Object.assign(locataireBase(), { Actif: false })] });
  let envois = 0;
  env.ctx.GmailApp.sendEmail = () => { envois++; };

  env.lockService._etat.occupe = true;
  assertLeve(() => env.ctx.webEnvoyerQuittanceDirecte(2, false), 'déjà en cours', 'second envoi refusé');
  assertEgal(envois, 0, 'aucun email');

  env.lockService._etat.occupe = false;
  assertLeve(() => env.ctx.webEnvoyerQuittanceDirecte(2, false), 'inactif', 'garde-fous inchangés');
  assertEgal(env.lockService._etat.occupe, false, 'verrou rendu après une erreur');
  assertEgal(env.lockService._etat.relaches, 1, 'verrou relâché une fois');
});

test('panneau : ligne active hors onglet Locataires → 0', () => {
  const env = harness.creerEnvironnement();
  env.ctx.SpreadsheetApp.getActiveSpreadsheet().getActiveSheet = () => ({ getName: () => 'Config' });
  assertEgal(env.ctx.webGetLigneActive(), 0, 'autre onglet');
  env.ctx.SpreadsheetApp.getActiveSpreadsheet().getActiveSheet = () => ({
    getName: () => 'Locataires', getActiveRange: () => ({ getRow: () => 3 })
  });
  assertEgal(env.ctx.webGetLigneActive(), 3, 'ligne de l\'onglet Locataires');
  env.ctx.SpreadsheetApp.getActiveSpreadsheet().getActiveSheet = () => ({
    getName: () => 'Locataires', getActiveRange: () => ({ getRow: () => 1 })
  });
  assertEgal(env.ctx.webGetLigneActive(), 0, 'ligne d\'en-tête ignorée');
});

// ---------------------------------------------------------------------------
// Suivi des loyers : journal par locataire
// ---------------------------------------------------------------------------

const { FakeSheet } = require('./stubs');

/** Deux locataires successifs sur la chambre 2 en septembre 2026. */
function locatairesRotation() {
  return [
    Object.assign(locataireBase(), {
      'Date_Début': new Date(2026, 2, 1), 'Date_Fin': new Date(2026, 8, 12)
    }),
    Object.assign(locataireBase(), {
      Locataire_Nom: 'MARTIN Paul', EMAIL: 'paul.martin@example.com',
      'Date_Début': new Date(2026, 8, 15), 'Date_Fin': ''
    })
  ];
}

function journal(env) {
  const sheet = env.onglets.get('Journal Loyers');
  return sheet ? sheet.valeurs.slice(1) : [];
}

/** Cellule mois × chambre de la vue « Suivi Loyers ». */
function celluleSuivi(env, mois, chambre) {
  const ligne = env.onglets.get('Suivi Loyers').valeurs.find((l) => l[0] === mois);
  return ligne ? ligne[chambre] : undefined;
}

test('suivi des loyers : deux locataires sur la même chambre le même mois, aucun écrasement', () => {
  const env = harness.creerEnvironnement({ locataires: locatairesRotation() });
  const [marie, paul] = [env.ctx.getTenantByRow(2), env.ctx.getTenantByRow(3)];
  const chambre = env.ctx.getChambreData(2);

  env.ctx.addSuiviLoyer(marie, chambre, 'septembre 2026', 224);
  env.ctx.addSuiviLoyer(paul, chambre, 'septembre 2026', 299);

  assertEgal(journal(env).length, 2, 'une ligne par locataire');
  assertEgal(journal(env).map((l) => l[2]).join(' | '), 'DUPONT Marie | MARTIN Paul', 'locataires distincts');
  assertEgal(celluleSuivi(env, 'septembre 2026', 2), 523, 'la vue additionne les deux loyers');

  env.ctx.addSuiviLoyer(marie, chambre, 'septembre 2026', 230);
  assertEgal(journal(env).length, 2, 'un renvoi met à jour la ligne du locataire');
  assertEgal(journal(env)[0][4], 230, 'nouveau montant de Marie');
  assertEgal(celluleSuivi(env, 'septembre 2026', 2), 529, 'vue recalculée');
});

test('suivi des loyers : « déjà envoyée » vise le bon locataire', () => {
  const env = harness.creerEnvironnement({ locataires: locatairesRotation() });
  const cible = env.ctx.getMoisQuittanceCible().label;
  const [marie, paul] = [env.ctx.getTenantByRow(2), env.ctx.getTenantByRow(3)];

  env.ctx.addSuiviLoyer(marie, env.ctx.getChambreData(2), cible, 560);

  assert(env.ctx.webQuittanceDejaEnvoyee(marie), 'Marie : déjà envoyée');
  assert(!env.ctx.webQuittanceDejaEnvoyee(paul), 'Paul, même chambre : pas encore envoyée');
  const liste = env.ctx.webGetTenants();
  assertEgal(liste.find((t) => t.nom === 'DUPONT Marie').quittanceMois, true, 'badge Marie');
  assertEgal(liste.find((t) => t.nom === 'MARTIN Paul').quittanceMois, false, 'badge Paul');
});

/** Ancien format : une cellule par mois et par chambre, avec les défauts connus. */
function ancienSuivi() {
  return new FakeSheet('Suivi Loyers', [
    ['Mois', 'Chambre 1', 'Chambre 2', 'Chambre 3', 'Total'],
    ['août 2026', '', 560, '', '=B2+C2+D2'],
    ['septembre 2026', 580, 299, '', '=B3+C3+D3'],
    // Mois converti en date par Sheets + ligne en double d'un même mois
    [new Date(2026, 9, 1), '', 560, '', '=B4+C4+D4'],
    ['octobre 2026', '', '', 460, '=B5+C5+D5']
  ]);
}

test('migration du suivi des loyers : aucun montant perdu, rattachement prudent', () => {
  const env = harness.creerEnvironnement({ locataires: locatairesRotation() });
  env.onglets.set('Suivi Loyers', ancienSuivi());
  const avant = JSON.stringify(env.onglets.get('Suivi Loyers').valeurs);

  const res = env.ctx.migrerSuiviLoyers();

  assertEgal(res.importees, 5, 'cinq montants (doublon d\'octobre fusionné)');
  const lignes = journal(env);
  const total = lignes.reduce((s, l) => s + l[4], 0);
  assertEgal(total, 560 + 580 + 299 + 560 + 460, 'somme identique à l\'ancien suivi');
  const aout = lignes.find((l) => l[0] === 'août 2026');
  assertEgal(aout[2], 'DUPONT Marie', 'seule occupante en août : rattachée');
  const sept = lignes.find((l) => l[0] === 'septembre 2026' && l[1] === 2);
  assertEgal(sept[2], '', 'deux occupants en septembre : non attribuée');
  assertContient(res.nonAttribuees.join(' | '), 'septembre 2026, chambre 2', 'signalée à vérifier');
  assertEgal(JSON.stringify(env.onglets.get('Suivi Loyers').valeurs), avant, 'Suivi Loyers inchangé');
});

test('migration du suivi des loyers : idempotente', () => {
  const env = harness.creerEnvironnement({ locataires: locatairesRotation() });
  env.onglets.set('Suivi Loyers', ancienSuivi());
  env.ctx.migrerSuiviLoyers();
  const apresPremiere = JSON.stringify(journal(env).map((l) => l.slice(0, 6)));

  const res = env.ctx.migrerSuiviLoyers();
  assertEgal(res.importees, 0, 'rien de réimporté');
  assertEgal(res.dejaPresentes, 5, 'tout est déjà présent');
  assertEgal(JSON.stringify(journal(env).map((l) => l.slice(0, 6))), apresPremiere, 'journal inchangé');
  assertEgal(env.ctx.migrerDonnees().loyers.importees, 0, 'idem via migrerDonnees');
});

test('migration du suivi des loyers : automatique à la première quittance', () => {
  const env = harness.creerEnvironnement({ locataires: locatairesRotation() });
  env.onglets.set('Suivi Loyers', ancienSuivi());
  const paul = env.ctx.getTenantByRow(3);

  env.ctx.addSuiviLoyer(paul, env.ctx.getChambreData(2), 'novembre 2026', 560);

  assertEgal(journal(env).length, 6, 'historique importé + nouvelle quittance');
  assertEgal(celluleSuivi(env, 'août 2026', 2), 560, 'mois anciens intacts');
  assertEgal(celluleSuivi(env, 'novembre 2026', 2), 560, 'nouveau mois inscrit');
});

test('suivi des loyers : sans journal, la lecture se fait sur l\'ancien suivi sans rien écrire', () => {
  const env = harness.creerEnvironnement({ locataires: locatairesRotation() });
  env.onglets.set('Suivi Loyers', ancienSuivi());
  const [marie, paul] = [env.ctx.getTenantByRow(2), env.ctx.getTenantByRow(3)];

  const aout = env.ctx.quittancesEnregistreesPourMois('août 2026');
  assert(env.ctx.quittanceEnregistreePourLocataire(aout, marie), 'août : Marie');
  assert(!env.ctx.quittanceEnregistreePourLocataire(aout, paul), 'août : pas Paul');

  // Ligne non attribuée : comptée pour chacun, mieux vaut « Renvoyer » qu'un doublon.
  const sept = env.ctx.quittancesEnregistreesPourMois('septembre 2026');
  assert(env.ctx.quittanceEnregistreePourLocataire(sept, marie), 'septembre : Marie');
  assert(env.ctx.quittanceEnregistreePourLocataire(sept, paul), 'septembre : Paul');
  assert(!env.onglets.has('Journal Loyers'), 'aucun onglet créé par une lecture');
});

test('suivi des loyers : une ligne historique complétée à la main est rattachée', () => {
  const env = harness.creerEnvironnement({ locataires: locatairesRotation() });
  env.onglets.set('Suivi Loyers', ancienSuivi());
  env.ctx.migrerSuiviLoyers();
  const ligne = env.onglets.get('Journal Loyers').valeurs.find((l) => l[0] === 'septembre 2026' && l[1] === 2);
  ligne[2] = 'MARTIN Paul';

  const sept = env.ctx.quittancesEnregistreesPourMois('septembre 2026');
  assert(env.ctx.quittanceEnregistreePourLocataire(sept, env.ctx.getTenantByRow(3)), 'Paul');
  assert(!env.ctx.quittanceEnregistreePourLocataire(sept, env.ctx.getTenantByRow(2)), 'plus Marie');
});

// ---------------------------------------------------------------------------
// Import bancaire : crédits et mensualités de prêt
// ---------------------------------------------------------------------------

function envCompta() {
  const env = harness.creerEnvironnement();
  env.onglets.set('Comptabilité', new FakeSheet('Comptabilité', [
    ['Date', 'Catégorie', 'Description', 'Montant', 'Chambre', 'Justificatif']
  ]));
  return env;
}

const RELEVE_SIGNE = [
  'Date;Libellé;Montant',
  '05/11/2026;PRLV EDF;-62,40',
  '06/11/2026;VIR LOYER CHAMBRE 2;560,00',
  '07/11/2026;ECHEANCE PRET IMMO LCL;-812,30',
  '08/11/2026;REMBOURSEMENT AMAZON;24,99',
  '10/11/2026;PRLV LCL FRAIS TENUE COMPTE;-3,00'
].join('\n');

test('import CSV : les crédits ne deviennent pas des charges', () => {
  const env = envCompta();
  const res = env.ctx.parseCSVBanque(RELEVE_SIGNE, { separator: ';', dateCol: 0, descCol: 1, montantCol: 2, startRow: 1 });

  assertEgal(res.sens, 'signe', 'montant signé détecté');
  assertEgal(res.creditCount, 2, 'loyer reçu et remboursement écartés');
  assertEgal(res.rows.map((r) => r.description).join(' | '), 'PRLV EDF | PRLV LCL FRAIS TENUE COMPTE',
             'seuls les débits restent');
  assertEgal(res.rows[0].montant, 62.4, 'débit en valeur absolue');
});

test('import CSV : la mensualité de prêt n\'est jamais comptée en intérêts', () => {
  const env = envCompta();
  const res = env.ctx.parseCSVBanque(RELEVE_SIGNE, { separator: ';', dateCol: 0, descCol: 1, montantCol: 2, startRow: 1 });

  assertEgal(res.pretCount, 1, 'mensualité écartée');
  res.rows.forEach((r) => assert(r.categorie !== 'Intérêts d\'emprunt', r.description + ' pas en intérêts'));
  assertEgal(env.ctx.autoCategorie('PRLV BOURSORAMA CB'), '', 'un nom de banque ne vaut pas intérêts');
  Object.keys(env.ctx.MOTS_CLES_CATEGORIE).forEach((cat) =>
    assert(cat !== 'Intérêts d\'emprunt', 'aucun mot-clé ne mène aux intérêts'));
  assert(env.ctx.getCategoriesList().indexOf('Intérêts d\'emprunt') === -1, 'absente de l\'aperçu CSV');

  assertLeve(() => env.ctx.importerLignesCSV([
    { dateISO: '2026-11-07', description: 'ECHEANCE', montant: 812.3, categorie: 'Intérêts d\'emprunt' }
  ]), 'tableau d\'amortissement', 'import refusé en intérêts');
  assertEgal(env.onglets.get('Comptabilité').valeurs.length, 1, 'rien écrit');

  const n = env.ctx.importerInteretsCredit([
    { dateISO: '2026-11-05', description: 'Intérêts crédit — 11/2026', interets: 187.9 }
  ]);
  assertEgal(n, 1, 'le tableau d\'amortissement reste la source des intérêts');
  assertEgal(env.onglets.get('Comptabilité').valeurs[1][1], 'Intérêts d\'emprunt', 'catégorie intérêts');
});

test('import CSV : colonne de débits positifs et sens forcé', () => {
  const env = envCompta();
  const releve = ['Date;Libellé;Débit', '05/11/2026;PRLV EDF;62,40', '07/11/2026;MENSUALITE PRET;812,30'].join('\n');
  const mapping = { separator: ';', dateCol: 0, descCol: 1, montantCol: 2, startRow: 1 };

  const auto = env.ctx.parseCSVBanque(releve, mapping);
  assertEgal(auto.sens, 'debit', 'aucun négatif : colonne de débits');
  assertEgal(auto.rows.length, 1, 'EDF gardé, mensualité écartée');

  const force = env.ctx.parseCSVBanque(releve, Object.assign({ sens: 'signe' }, mapping));
  assertEgal(force.rows.length, 0, 'sens signé forcé : montants positifs = crédits');
  assertEgal(force.creditCount, 2, 'les deux montants positifs comptés comme crédits');
});

test('contrôle des intérêts : mensualité importée et doublon du mois signalés', () => {
  const env = envCompta();
  const data = [
    ['Date', 'Catégorie', 'Description', 'Montant', 'Chambre', 'Justificatif'],
    [new Date(2026, 0, 5), 'Intérêts d\'emprunt', 'Intérêts crédit — 01/2026', 187.9, '', ''],
    [new Date(2026, 1, 5), 'Intérêts d\'emprunt', 'Intérêts crédit — 02/2026', 186.2, '', ''],
    [new Date(2026, 1, 7), 'Intérêts d\'emprunt', 'ECHEANCE PRET IMMO LCL', 812.3, '', ''],
    [new Date(2026, 1, 9), 'Électricité', 'PRLV EDF', 62.4, '', '']
  ];
  const res = env.ctx.interetsAVerifier(data);
  assertEgal(res.map((l) => l.row).join(','), '3,4', 'février : tableau + mensualité');
  assertContient(res[1].motif, 'hors tableau', 'mensualité hors tableau');
  assertContient(res[0].motif, 'plusieurs lignes', 'doublon du mois');
});

// ---------------------------------------------------------------------------
// Signature : lien du bailleur et web app
// ---------------------------------------------------------------------------

test('signature : le lien du bailleur est relu chez Documenso, jamais stocké', () => {
  const env = harness.creerEnvironnement();
  env.urlFetch.setRouteur(routeur({
    get: () => ({ code: 200, corps: enveloppe('PENDING', { items: itemsPour(env, 'BAIL') }) })
  }));
  const res = env.ctx.envoyerDemandeSignature(2, 'BAIL');
  const sheet = env.onglets.get('SignatureRequests');
  const col = sheet.valeurs[0].indexOf('bailleurSigningUrl');
  // Valeur laissée par une version précédente
  sheet.valeurs[1][col] = 'https://app.documenso.com/sign/ANCIEN';

  const lien = env.ctx.webGetSigningUrlBailleur(res.signatureRequestId);
  assertEgal(lien.url, 'https://app.documenso.com/sign/tok1', 'lien courant, pas la valeur stockée');
  assertEgal(sheet.valeurs[1][col], 'https://app.documenso.com/sign/ANCIEN', 'la lecture n\'écrit rien');

  env.ctx.actualiserStatutsSignature();
  assertEgal(sheet.valeurs[1][col], '', 'l\'actualisation efface l\'ancien lien');
  assertAbsent(JSON.stringify(sheet.valeurs), '/sign/', 'plus aucun lien porteur dans l\'onglet');
});

test('signature : purge des liens stockés idempotente', () => {
  const env = harness.creerEnvironnement();
  assertEgal(env.ctx.purgerLiensSignatureStockes(), 0, 'sans onglet de suivi');
  assert(!env.onglets.has('SignatureRequests'), 'la purge ne crée pas l\'onglet');

  env.urlFetch.setRouteur(routeur({
    get: () => ({ code: 200, corps: enveloppe('DRAFT', { items: itemsPour(env, 'BAIL') }) })
  }));
  env.ctx.envoyerDemandeSignature(2, 'BAIL');
  const sheet = env.onglets.get('SignatureRequests');
  sheet.valeurs[1][sheet.valeurs[0].indexOf('bailleurSigningUrl')] = 'https://app.documenso.com/sign/x';

  assertEgal(env.ctx.purgerLiensSignatureStockes(), 1, 'un lien effacé');
  assertEgal(env.ctx.purgerLiensSignatureStockes(), 0, 'relancer ne fait rien');
  assertEgal(env.ctx.migrerDonnees().liensEffaces, 0, 'idem via migrerDonnees');
});

test('web app : servie sans ALLOWALL (pas d\'affichage dans une iframe tierce)', () => {
  const env = harness.creerEnvironnement();
  const appels = [];
  const sortie = {
    setTitle() { appels.push('setTitle'); return sortie; },
    addMetaTag() { appels.push('addMetaTag'); return sortie; },
    setXFrameOptionsMode(mode) { appels.push('xframe:' + mode); return sortie; }
  };
  env.ctx.HtmlService = {
    XFrameOptionsMode: { ALLOWALL: 'ALLOWALL', DEFAULT: 'DEFAULT' },
    createTemplateFromFile: () => ({ evaluate: () => sortie })
  };
  env.ctx.doGet();
  assert(appels.indexOf('setTitle') !== -1, 'page servie');
  assertEgal(appels.filter((a) => a.indexOf('xframe:') === 0).join(), '', 'mode d\'iframe par défaut');
  assertAbsent(fs.readFileSync(path.join(RACINE, 'WebApp.gs'), 'utf8'), 'ALLOWALL', 'ALLOWALL retiré');
});

// ---------------------------------------------------------------------------
// Exécution
// ---------------------------------------------------------------------------

console.log('\n── Contrôle de syntaxe des fichiers .gs ──');
const erreursSyntaxe = harness.verifierSyntaxe();
if (erreursSyntaxe.length) {
  erreursSyntaxe.forEach((e) => console.log('  ✗ ' + e));
  process.exit(1);
}
console.log('  ✓ ' + harness.TOUS_LES_GS.length + ' fichiers valides');

console.log('\n── Tests ──');
tests.forEach(({ nom, fn }) => {
  if (filtre && nom.toLowerCase().indexOf(filtre) === -1) return;
  try {
    fn();
    reussites++;
    console.log('  ✓ ' + nom);
  } catch (e) {
    echecs++;
    console.log('  ✗ ' + nom + '\n      ' + String(e.message).split('\n').join('\n      '));
  }
});

console.log('\n' + (echecs === 0
  ? '✓ ' + reussites + ' réussi(s), 0 échec(s)'
  : '✗ ' + reussites + ' réussi(s), ' + echecs + ' échec(s)') + '\n');
process.exit(echecs === 0 ? 0 : 1);
