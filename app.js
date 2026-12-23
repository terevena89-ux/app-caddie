// =========================================================
// Caddie — bons de réduction, bons plans, wishlist, abonnements
//   1. Outils et réglages de l'appareil   2. Données et synchro (Firebase)
//   3. Calculs (échéances, offres, rappels)  4. Écrans
//   5. Fiches   6. Formulaires Modifier   7. Réglages   8. Excel
//   9. Clics et démarrage
// =========================================================
import { initializeApp } from "https://www.gstatic.com/firebasejs/12.4.0/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/12.4.0/firebase-auth.js";
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
  doc, collection, onSnapshot, setDoc, deleteDoc, writeBatch
} from "https://www.gstatic.com/firebasejs/12.4.0/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";
import { chargerExcelJS, ajouterFeuille, telechargerClasseur, lireClasseur } from "./excel-style.js";

const VERSION = "0.1.3";
const NOM_APPLI = "app-caddie";
const MODE_DEMO = new URLSearchParams(location.search).has("demo");

// ---------- 1. Outils ----------
const $ = id => document.getElementById(id);
const echapper = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const simple = s => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const nouvelId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const ic = (nom, cls = "ic") => `<svg class="${cls}"><use href="#i-${nom}"/></svg>`;
const pad = n => String(n).padStart(2, "0");
const isoDe = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dateDe = iso => { const [a, m, j] = iso.split("-").map(Number); return new Date(a, m - 1, j); };
const auj = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const plusJours = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const ecart = (a, b) => Math.round((b - a) / 864e5);
const joursAvant = iso => ecart(auj(), dateDe(iso));
const MOIS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const JOURS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
const JOURS_C = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."];
const dateCourte = iso => { if (!iso) return ""; const d = dateDe(iso); return `${pad(d.getDate())} ${MOIS[d.getMonth()]}`; };
const dateLongue = iso => { if (!iso) return ""; const d = dateDe(iso); return `${JOURS_C[d.getDay()]} ${d.getDate()} ${MOIS[d.getMonth()]}${d.getFullYear() !== auj().getFullYear() ? " " + d.getFullYear() : ""}`; };
const eur = n => n == null || n === "" || isNaN(n) ? "" : (Math.round(n * 100) % 100 ? Number(n).toFixed(2).replace(".", ",") : String(Math.round(n))) + " €";
const nombre = v => { const n = parseFloat(String(v ?? "").replace(",", ".").replace(/[^\d.-]/g, "")); return isNaN(n) ? null : n; };
const urg = j => j <= 7 ? "r" : j <= 14 ? "o" : "";
const idealo = nom => "https://www.idealo.fr/prechcat.html?q=" + encodeURIComponent(nom);
const lienSur = u => /^https?:\/\//i.test(u || "") ? u : (u ? "https://" + u : "");

// Réglages de l'appareil (pas synchronisés)
const RUBRIQUES = { accueil: "Caddie", bons: "Bons", plans: "Bons plans", envies: "Wishlist", abos: "Abonnements" };
const NOMS_RUB = { accueil: "Accueil", bons: "Bons", plans: "Bons plans", envies: "Wishlist", abos: "Abonnements" };
const ENCRE = "#111111";
const NUANCIER = [ENCRE, "#9A5B12", "#A4442F", "#A23E6A", "#6E3A63", "#5B4A9E", "#2F5592", "#1E6A78", "#2E6B4C", "#6B7322", "#4A5260"];
const COULEURS_DEF = { accueil: ENCRE, bons: "#9A5B12", plans: "#2E6B4C", envies: "#2F5592", abos: "#6E3A63" };

let reglages = { theme: "auto", animations: "completes", onglet: "accueil", demarrage: "derniere", alerteBons: 14, rappelAbos: 3, totalAbos: "mois", couleurs: { ...COULEURS_DEF } };
try {
  const r = JSON.parse(localStorage.getItem("caddie-reglages")) || {};
  reglages = { ...reglages, ...r, couleurs: { ...COULEURS_DEF, ...(r.couleurs || {}) } };
} catch (e) {}
function changerReglage(cle, val) {
  reglages[cle] = val;
  try { localStorage.setItem("caddie-reglages", JSON.stringify(reglages)); } catch (e) {}
}

// ---------- 2. Données et synchro ----------
// Un élément = un document Firestore : users/{uid}/app-caddie/donnees/{bons|plans|envies|abos}/{id}.
// Le document « donnees » garde les comptes de paiement et les notes.
const COLS = ["bons", "plans", "envies", "abos"];
const data = { bons: new Map(), plans: new Map(), envies: new Map(), abos: new Map() };
let comptes = [];
let idees = "";
let texteCompte = "";   // Réglages › Compte
let db = null, auth = null, refDonnees = null;
const refsCol = {};
let metaSynchro = null;

const PRIOS = { 3: "Prioritaire", 2: "Envie", 1: "Un jour" };
const TYPES_PLAN = { promo: "Promos récurrentes", cashback: "Cashback", avantage: "Avantages" };
const TYPES_COURT = { promo: "Promo", cashback: "Cashback", avantage: "Avantage" };
const FREQS = { mois: "par mois", an: "par an", trimestre: "par trimestre", semaine: "par semaine" };
const PAR_MOIS = { mois: 1, an: 1 / 12, trimestre: 1 / 3, semaine: 52 / 12 };
const MODES_RAPPEL = { "": "Aucun", semaine: "Chaque semaine", mois: "Chaque mois", weekend1: "1er week-end du mois" };

const isoOk = v => /^\d{4}-\d{2}-\d{2}$/.test(v || "") ? v : "";
const NORMALISER = {
  bons: o => ({
    id: String(o.id || nouvelId()), magasin: String(o.magasin || ""), valeur: String(o.valeur || ""),
    expire: isoOk(o.expire), condition: String(o.condition || ""), code: String(o.code || ""),
    note: String(o.note || ""), modifie: Number(o.modifie) || Date.now()
  }),
  plans: o => {
    const r = o.rappel || {};
    return {
      id: String(o.id || nouvelId()), type: TYPES_PLAN[o.type] ? o.type : "promo",
      magasin: String(o.magasin || ""), offre: String(o.offre || ""), quand: String(o.quand || ""),
      rappel: { mode: MODES_RAPPEL[r.mode] !== undefined ? (r.mode || "") : "", jour: Number(r.jour) || 0, du: Number(r.du) || 1, au: Number(r.au) || Number(r.du) || 1 },
      lien: String(o.lien || ""), note: String(o.note || ""), modifie: Number(o.modifie) || Date.now()
    };
  },
  envies: o => ({
    id: String(o.id || nouvelId()), nom: String(o.nom || ""), prio: [1, 2, 3].includes(Number(o.prio)) ? Number(o.prio) : 2,
    pour: String(o.pour || ""), offrir: !!o.offrir, occasion: String(o.occasion || ""),
    options: (Array.isArray(o.options) ? o.options : []).map(x => ({
      nom: String(x.nom || ""), magasin: String(x.magasin || ""), prix: nombre(x.prix), lien: String(x.lien || ""), note: String(x.note || "")
    })).filter(x => x.nom || x.magasin || x.prix != null || x.lien),
    comparateur: String(o.comparateur || ""), reflexion: String(o.reflexion || ""), modifie: Number(o.modifie) || Date.now()
  }),
  abos: o => ({
    id: String(o.id || nouvelId()), nom: String(o.nom || ""), prix: nombre(o.prix) ?? 0,
    freq: FREQS[o.freq] ? o.freq : "mois", echeance: isoOk(o.echeance), compte: String(o.compte || ""),
    offre: o.offre && isoOk(o.offre.fin) ? { prix: nombre(o.offre.prix) ?? 0, fin: o.offre.fin } : null,
    lien: String(o.lien || ""), note: String(o.note || ""), modifie: Number(o.modifie) || Date.now()
  })
};

function sauverDemo() {
  const d = { comptes, idees };
  COLS.forEach(c => { d[c] = [...data[c].values()]; });
  try { localStorage.setItem("caddie-demo", JSON.stringify(d)); } catch (e) {}
}

function enregistrer(col, obj) {
  obj = NORMALISER[col]({ ...obj, modifie: Date.now() });
  data[col].set(obj.id, obj);
  if (MODE_DEMO) sauverDemo();
  else setDoc(doc(refsCol[col], obj.id), obj).catch(erreurEcriture);
  dessiner();
  return obj;
}

function supprimer(col, id) {
  data[col].delete(id);
  if (MODE_DEMO) sauverDemo();
  else deleteDoc(doc(refsCol[col], id)).catch(erreurEcriture);
  dessiner();
}

// Document « donnees » reçu ? Avant, notes et comptes sont vides : les enregistrer remplacerait les vrais
let donneesRecues = false;
function peutEcrire() {
  if (MODE_DEMO || donneesRecues) return true;
  toast(navigator.onLine ? "Chargement : réessaie dans un instant" : "Hors ligne : attends le réseau pour modifier");
  return false;
}
function enregistrerDonnees(champs) {
  if (!peutEcrire()) return;
  if (MODE_DEMO) sauverDemo();
  else setDoc(refDonnees, champs, { merge: true }).catch(erreurEcriture);
}
function enregistrerIdees(texte) { idees = texte; enregistrerDonnees({ idees }); }
function enregistrerComptes() { enregistrerDonnees({ comptes }); }

function erreurEcriture(err) { console.error(err); toast("Échec de l'enregistrement"); }

function demarrerFirebase() {
  const app = initializeApp(firebaseConfig);
  auth = getAuth(app);
  db = initializeFirestore(app, {
    ignoreUndefinedProperties: true,
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
  });
  onAuthStateChanged(auth, user => {
    if (!user) { $("ecran-connexion").hidden = false; $("appli").hidden = true; return; }
    $("ecran-connexion").hidden = true; $("appli").hidden = false;
    texteCompte = `Connecté : ${user.displayName || user.email}`;
    refDonnees = doc(db, "users", user.uid, NOM_APPLI, "donnees");
    COLS.forEach(col => {
      refsCol[col] = collection(refDonnees, col);
      onSnapshot(refsCol[col], { includeMetadataChanges: true }, snap => {
        majSynchro(snap.metadata);
        if (snap.metadata.hasPendingWrites && !snap.docChanges().length) return;
        data[col] = new Map(snap.docs.map(d => { const o = NORMALISER[col](d.data()); return [o.id, o]; }));
        // Ménage des bons expirés : seulement sur des données fraîches du serveur
        if (col === "bons" && !snap.metadata.fromCache) retirerExpires();
        dessiner();
        if (couche && couche.type === "fiche") rafraichirFiche();
      });
    });
    // metadata : sans elle, « absent du cache » puis « absent du serveur » ne donne qu'un appel (donneesRecues resterait faux)
    let texteLu = null;
    onSnapshot(refDonnees, { includeMetadataChanges: true }, snap => {
      if (snap.exists() || !snap.metadata.fromCache) donneesRecues = true;
      const d = snap.exists() ? snap.data() : {}, texte = JSON.stringify(d);
      if (texte === texteLu) return;   // simple accusé de réception : ne pas redessiner les Réglages
      texteLu = texte;
      idees = d.idees || "";
      comptes = Array.isArray(d.comptes) ? d.comptes.map(String) : [];
      NotesIdees.maj(idees);
      majReglages();
    });
  });
}

function demarrerDemo() {
  let d = null;
  try { d = JSON.parse(localStorage.getItem("caddie-demo")); } catch (e) {}
  if (!d) d = exemples();
  COLS.forEach(c => { data[c] = new Map((d[c] || []).map(o => { const x = NORMALISER[c](o); return [x.id, x]; })); });
  comptes = d.comptes || [];
  idees = d.idees || "";
  $("ecran-connexion").hidden = true; $("appli").hidden = false;
  texteCompte = "Mode démo : données gardées sur cet appareil.";
  majSynchro(null);
  retirerExpires();
  dessiner();
}

// Données d'exemple du mode démo (pour voir l'appli remplie)
function exemples() {
  const j = n => isoDe(plusJours(auj(), n));
  return {
    comptes: ["Compte perso", "Carte joint"],
    bons: [
      { magasin: "Decathlon", valeur: "10 €", expire: j(3), condition: "dès 50 €", code: "DECA10" },
      { magasin: "Picard", valeur: "-30 %", expire: j(6), condition: "2e article" },
      { magasin: "Sephora", valeur: "-20 %", expire: j(12), condition: "en magasin" },
      { magasin: "Fnac", valeur: "5 €", expire: j(38), condition: "en ligne" },
      { magasin: "Leroy Merlin", valeur: "15 €", expire: j(87), condition: "dès 100 €" }
    ],
    plans: [
      { type: "promo", magasin: "Picard", offre: "4 pour 3", quand: "1er week-end du mois", rappel: { mode: "weekend1" } },
      { type: "promo", magasin: "Monoprix", offre: "-25 % le 2e", quand: "le mardi", rappel: { mode: "semaine", jour: 2 } },
      { type: "promo", magasin: "Decathlon", offre: "Livraison offerte", quand: "dès 50 €" },
      { type: "cashback", magasin: "Booking", offre: "4 %", quand: "via iGraal", lien: "https://fr.igraal.com" },
      { type: "cashback", magasin: "Fnac", offre: "2 %", quand: "via Poulpeo" },
      { type: "avantage", magasin: "Uber Eats", offre: "-10 %", quand: "carte Visa perso" },
      { type: "avantage", magasin: "Cinéma", offre: "place à 7 €", quand: "CE" }
    ],
    envies: [
      { nom: "Casque anti-bruit", prio: 3, options: [
        { nom: "Sony XM5", magasin: "Amazon", prix: 299, note: "le plus silencieux" },
        { nom: "Sony XM5", magasin: "Fnac", prix: 329, note: "retrait demain" },
        { nom: "Sony XM4", magasin: "Boulanger", prix: 229, note: "ancien modèle, presque pareil" },
        { nom: "Bose QC Ultra", magasin: "Darty", prix: 349, note: "plus confortable ?" }],
        reflexion: "Le XM4 suffit si je le trouve sous 200 €.\nEssayer le Bose en magasin. Attendre les soldes ?" },
      { nom: "Chaussures trail", prio: 3, options: [{ magasin: "Decathlon", prix: 110 }, { magasin: "i-Run", prix: 125 }] },
      { nom: "Plaid en laine", prio: 2, offrir: true, pour: "Léa", occasion: "Noël", options: [{ nom: "Plaid gris", magasin: "Maisons du Monde", prix: 59, note: "130 × 170" }] },
      { nom: "Lampe de bureau", prio: 1, options: [{ magasin: "Ikea", prix: 45 }, { magasin: "Habitat", prix: 62 }] }
    ],
    abos: [
      { nom: "Free Mobile", prix: 19.99, freq: "mois", echeance: j(1), compte: "Compte perso" },
      { nom: "Disney+", prix: 9.99, freq: "mois", echeance: j(3), compte: "Carte joint", offre: { prix: 0, fin: j(3) } },
      { nom: "Netflix", prix: 13.49, freq: "mois", echeance: j(8), compte: "Compte perso" },
      { nom: "Spotify", prix: 11.12, freq: "mois", echeance: j(14), compte: "Carte joint" },
      { nom: "Box SFR", prix: 34.99, freq: "mois", echeance: j(20), compte: "Compte perso", offre: { prix: 19.99, fin: j(27) } },
      { nom: "Amazon Prime", prix: 69.9, freq: "an", echeance: j(89), compte: "Compte perso" }
    ]
  };
}

async function seConnecter() {
  const fournisseur = new GoogleAuthProvider();
  $("connexion-erreur").hidden = true;
  try { await signInWithPopup(auth, fournisseur); }
  catch (err) {
    if (err.code === "auth/popup-blocked" || err.code === "auth/operation-not-supported-in-this-environment") signInWithRedirect(auth, fournisseur);
    else if (err.code !== "auth/popup-closed-by-user" && err.code !== "auth/cancelled-popup-request") {
      $("connexion-erreur").textContent = "Connexion impossible : " + err.message;
      $("connexion-erreur").hidden = false;
    }
  }
}

function majSynchro(meta) {
  if (meta !== undefined) metaSynchro = meta;
  let cls = "", texte = "Synchronisé";
  if (MODE_DEMO) { cls = "off"; texte = "Aucune (démo)"; }
  else if (!navigator.onLine) { cls = "off"; texte = "Hors ligne"; }
  else if (metaSynchro && metaSynchro.hasPendingWrites) { cls = "attente"; texte = "En attente"; }
  $("synchro").className = "synchro " + cls;
  $("synchro").querySelector("span").textContent = texte;
}
addEventListener("online", () => majSynchro());
addEventListener("offline", () => majSynchro());

// Bons expirés : retirés tout seuls (choix fait), avec « Annuler »
let expiresFaits = false;
function retirerExpires() {
  if (expiresFaits) return;
  expiresFaits = true;
  const partis = [...data.bons.values()].filter(b => b.expire && joursAvant(b.expire) < 0);
  if (!partis.length) return;
  partis.forEach(b => supprimer("bons", b.id));
  toast(`${partis.length} bon${partis.length > 1 ? "s" : ""} expiré${partis.length > 1 ? "s" : ""} retiré${partis.length > 1 ? "s" : ""}`, "Annuler",
    () => partis.forEach(b => enregistrer("bons", b)));
}

// ---------- 3. Calculs ----------
function ajouterPeriode(d, freq) {
  if (freq === "an") return new Date(d.getFullYear() + 1, d.getMonth(), d.getDate());
  if (freq === "trimestre") return new Date(d.getFullYear(), d.getMonth() + 3, d.getDate());
  if (freq === "semaine") return plusJours(d, 7);
  return new Date(d.getFullYear(), d.getMonth() + 1, d.getDate());
}
// L'échéance enregistrée peut être passée : on avance jusqu'à la prochaine
function prochaine(a) {
  if (!a.echeance) return "";
  let d = dateDe(a.echeance);
  const t = auj();
  for (let i = 0; d < t && i < 600; i++) d = ajouterPeriode(d, a.freq);
  return isoDe(d);
}
const offreActive = a => !!(a.offre && joursAvant(a.offre.fin) >= 0);
const prixActuel = a => offreActive(a) ? a.offre.prix : a.prix;
const parMois = a => prixActuel(a) * PAR_MOIS[a.freq];

// Prochaine fois qu'un bon plan récurrent a lieu : { dans: jours, debut, fin }
function occurrence(p) {
  const r = p.rappel;
  if (!r || !r.mode) return null;
  const t = auj(), a = t.getFullYear(), m = t.getMonth();
  if (r.mode === "semaine") { const k = (r.jour - t.getDay() + 7) % 7; return { dans: k, debut: plusJours(t, k) }; }
  if (r.mode === "mois") {
    const du = Math.min(r.du, 28), au = Math.max(du, Math.min(r.au, 31));
    if (t.getDate() >= du && t.getDate() <= au) return { dans: 0, debut: t, fin: new Date(a, m, au) };
    const deb = t.getDate() < du ? new Date(a, m, du) : new Date(a, m + 1, du);
    return { dans: ecart(t, deb), debut: deb, fin: new Date(deb.getFullYear(), deb.getMonth(), au) };
  }
  if (r.mode === "weekend1") {
    for (let k = 0; k < 2; k++) {
      const premier = new Date(a, m + k, 1);
      const sam = plusJours(premier, (6 - premier.getDay() + 7) % 7), dim = plusJours(sam, 1);
      if (dim >= t) return { dans: Math.max(0, ecart(t, sam)), debut: sam, fin: dim };
    }
  }
  return null;
}
function texteRappel(r) {
  if (!r || !r.mode) return "";
  if (r.mode === "semaine") return "chaque " + JOURS[r.jour];
  if (r.mode === "mois") return r.du === r.au ? `le ${r.du} de chaque mois` : `du ${r.du} au ${r.au} de chaque mois`;
  return "1er week-end du mois";
}
function quandOcc(o) {
  if (o.dans === 0) return { gros: o.fin && ecart(auj(), o.fin) > 0 ? "jusqu'au " + JOURS_C[o.fin.getDay()] : "aujourd'hui", petit: o.fin ? dateCourte(isoDe(o.fin)) : "" };
  if (o.dans === 1) return { gros: "demain", petit: dateCourte(isoDe(o.debut)) };
  return { gros: JOURS_C[o.debut.getDay()], petit: dateCourte(isoDe(o.debut)) };
}

const prixOptions = e => e.options.map(x => x.prix).filter(x => x != null);
const meilleurPrix = e => { const p = prixOptions(e); return p.length ? Math.min(...p) : null; };

// ---------- 4. Écrans ----------
// Rubrique au démarrage : celle réglée, sinon la dernière ouverte
let onglet = RUBRIQUES[reglages.demarrage] ? reglages.demarrage : RUBRIQUES[reglages.onglet] ? reglages.onglet : "accueil";
let recherche = "";
const filtres = { plans: "", envies: "" };

function appliquerCouleur() {
  const c = reglages.couleurs[onglet] || ENCRE;
  // Encre = couleur du texte (reste lisible en sombre)
  document.documentElement.style.setProperty("--rub", c === ENCRE ? "var(--texte)" : c);
}

// PC (≥ 1000 px) : colonne de gauche, tableaux, colonnes côte à côte
const BUREAU = matchMedia("(min-width: 1000px)");
BUREAU.addEventListener("change", () => dessiner());

function dessiner() {
  appliquerCouleur();
  $("titre").textContent = BUREAU.matches && onglet === "accueil" ? "Accueil" : RUBRIQUES[onglet]; // PC : « Caddie » est déjà dans la colonne
  document.querySelectorAll("[data-onglet]").forEach(b => b.setAttribute("aria-pressed", b.dataset.onglet === onglet));
  const surAccueil = onglet === "accueil";
  $("btn-chercher").hidden = surAccueil;
  $("btn-ajouter").hidden = surAccueil;
  $("btn-reglages").hidden = !surAccueil;
  if (surAccueil) $("barre-cherche").hidden = true;
  else if (BUREAU.matches) $("barre-cherche").hidden = false;
  $("contenu").innerHTML = ECRANS[onglet]();
}

const cherche = (...champs) => { const q = simple(recherche).trim(); return !q || simple(champs.join(" ")).includes(q); };
const vide = t => `<div class="vide">${t}</div>`;
const sec = (t, d = "") => `<div class="sec"><span>${t}</span>${d ? `<span>${d}</span>` : ""}</div>`;
const ouvre = (col, id) => `data-fiche="${col}" data-id="${id}"`;

function ligneBon(b) {
  const j = b.expire ? joursAvant(b.expire) : null;
  return `<button class="li" type="button" ${ouvre("bons", b.id)}><span class="val">${echapper(b.valeur)}</span>
    <span class="t"><b>${echapper(b.magasin)}</b><span class="sub" style="display:block">${echapper(b.condition) || "&nbsp;"}</span></span>
    ${j == null ? "" : `<span class="dl ${urg(j)}">${j === 0 ? "auj." : j + " j"}<small>${dateCourte(b.expire)}</small></span>`}</button>`;
}
function ligneEnvie(e) {
  const p = meilleurPrix(e);
  return `<button class="li" type="button" ${ouvre("envies", e.id)}><span class="t"><b>${echapper(e.nom)}</b>${e.offrir ? ` <span class="pour">pour ${echapper(e.pour || "offrir")}</span>` : ""}</span>
    ${p == null ? "" : `<span class="prix">${prixOptions(e).length > 1 ? "<small>dès </small>" : ""}${eur(p)}</span>`}</button>`;
}
function lignePlan(p, avecQuand) {
  const o = avecQuand && occurrence(p), q = o && quandOcc(o);
  return `<button class="li" type="button" ${ouvre("plans", p.id)}><span class="t"><b>${echapper(p.magasin)}</b>${avecQuand ? " · " + echapper(p.offre) : ""}
    <span class="sub" style="display:block">${echapper(p.quand || texteRappel(p.rappel)) || "&nbsp;"}</span></span>
    ${q ? `<span class="dl">${q.gros}<small>${q.petit}</small></span>` : `<span class="prix">${echapper(p.offre)}</span>`}</button>`;
}

const tri = (a, b) => a.localeCompare(b, "fr", { sensitivity: "base" });
const ECRANS = {
  accueil() {
    const blocs = [];
    const bons = [...data.bons.values()].filter(b => b.expire && joursAvant(b.expire) <= reglages.alerteBons).sort((a, b) => a.expire.localeCompare(b.expire));
    if (bons.length) blocs.push(sec("Bons qui expirent") + bons.map(ligneBon).join(""));
    const offres = [...data.abos.values()].filter(a => offreActive(a) && joursAvant(a.offre.fin) <= 45).sort((a, b) => a.offre.fin.localeCompare(b.offre.fin));
    if (offres.length) blocs.push(sec("Fin d’offre") + offres.map(a => {
      const j = joursAvant(a.offre.fin);
      return `<button class="li" type="button" ${ouvre("abos", a.id)}><span class="t"><b>${echapper(a.nom)}</b>
        <span class="sub" style="display:block">${a.offre.prix ? eur(a.offre.prix) : "essai gratuit"} → ${eur(a.prix)} ${FREQS[a.freq].replace("par ", "/ ")}</span></span>
        <span class="dl ${urg(j)}">${j === 0 ? "auj." : j + " j"}<small>${dateCourte(a.offre.fin)}</small></span></button>`;
    }).join(""));
    // Réglage « Rappel abonnement » : échéances proches (0 = jamais)
    const echeances = reglages.rappelAbos ? [...data.abos.values()].map(a => ({ a, p: prochaine(a) }))
      .filter(x => x.p && joursAvant(x.p) <= reglages.rappelAbos).sort((x, y) => x.p.localeCompare(y.p)) : [];
    if (echeances.length) blocs.push(sec("Échéances") + echeances.map(({ a, p }) => {
      const j = joursAvant(p);
      return `<button class="li" type="button" ${ouvre("abos", a.id)}><span class="t"><b>${echapper(a.nom)}</b>
        <span class="sub" style="display:block">${eur(prixActuel(a))} ${FREQS[a.freq].replace("par ", "/ ")}${a.compte ? " · " + echapper(a.compte) : ""}</span></span>
        <span class="dl ${urg(j)}">${j === 0 ? "auj." : j + " j"}<small>${dateCourte(p)}</small></span></button>`;
    }).join(""));
    const envies = [...data.envies.values()].filter(e => e.prio === 3).sort((a, b) => tri(a.nom, b.nom));
    if (envies.length) blocs.push(sec("Envies prioritaires") + envies.map(ligneEnvie).join(""));
    const plans = [...data.plans.values()].map(p => ({ p, o: occurrence(p) })).filter(x => x.o && x.o.dans <= 3).sort((a, b) => a.o.dans - b.o.dans);
    if (plans.length) blocs.push(sec("En ce moment") + plans.map(x => lignePlan(x.p, true)).join(""));
    return blocs.length ? colonnes(blocs, "c2") : vide("Rien à surveiller.");
  },
  bons() {
    const l = [...data.bons.values()].filter(b => cherche(b.magasin, b.valeur, b.condition, b.code, b.note))
      .sort((a, b) => (a.expire || "9999").localeCompare(b.expire || "9999") || tri(a.magasin, b.magasin));
    if (!data.bons.size) return vide("Aucun bon pour l’instant.");
    if (!l.length) return vide("Aucun résultat.");
    if (!BUREAU.matches) return l.map(ligneBon).join("");
    return tableau(["Valeur", "Magasin", "Conditions", "Code", "Note", "Expire"], l.map(b => {
      const j = b.expire ? joursAvant(b.expire) : null;
      return { col: "bons", id: b.id, cases: [`<span class="val">${echapper(b.valeur)}</span>`, `<b>${echapper(b.magasin)}</b>`,
        echapper(b.condition), b.code ? `<span class="code">${echapper(b.code)}</span>` : "", `<span class="sub">${echapper(b.note)}</span>`,
        j == null ? "" : `<span class="${urg(j)}">${j === 0 ? "aujourd’hui" : "dans " + j + " j"}</span> <span class="sub">${dateCourte(b.expire)}</span>`] };
    }), ["", "", "", "", "note", "num"]);
  },
  plans() {
    const f = filtres.plans;
    const h = `<div class="filtre">${[["", "Tous"], ["promo", "Promos"], ["cashback", "Cashback"], ["avantage", "Avantages"]]
      .map(([k, v]) => `<button type="button" data-filtre="plans" data-val="${k}" aria-pressed="${f === k}">${v}</button>`).join("")}</div>`;
    const blocs = [];
    Object.keys(TYPES_PLAN).filter(t => !f || t === f).forEach(t => {
      const l = [...data.plans.values()].filter(p => p.type === t && cherche(p.magasin, p.offre, p.quand, p.note)).sort((a, b) => tri(a.magasin, b.magasin));
      if (l.length) blocs.push(sec(TYPES_PLAN[t]) + l.map(p => lignePlan(p, false)).join(""));
    });
    return blocs.length ? h + colonnes(blocs, "c3") : h + vide(data.plans.size ? "Aucun résultat." : "Aucun bon plan pour l’instant.");
  },
  envies() {
    const f = filtres.envies;
    const h = `<div class="filtre">${[["", "Tout"], ["moi", "Pour moi"], ["offrir", "À offrir"]]
      .map(([k, v]) => `<button type="button" data-filtre="envies" data-val="${k}" aria-pressed="${f === k}">${v}</button>`).join("")}</div>`;
    const blocs = [];
    [3, 2, 1].forEach(pr => {
      const l = [...data.envies.values()].filter(e => e.prio === pr && (!f || (f === "offrir") === e.offrir)
        && cherche(e.nom, e.pour, e.occasion, e.reflexion, e.options.map(x => x.nom + " " + x.magasin).join(" ")))
        .sort((a, b) => tri(a.nom, b.nom));
      if (l.length) blocs.push(sec(PRIOS[pr] + (pr > 1 ? "s" : "")) + l.map(ligneEnvie).join(""));
    });
    return blocs.length ? h + colonnes(blocs, "c3") : h + vide(data.envies.size ? "Aucun résultat." : "Aucune envie pour l’instant.");
  },
  abos() {
    const tous = [...data.abos.values()];
    if (!tous.length) return vide("Aucun abonnement pour l’instant.");
    const total = tous.reduce((s, a) => s + parMois(a), 0);
    const parCompte = {};
    tous.forEach(a => { const c = a.compte || "Sans compte"; parCompte[c] = (parCompte[c] || 0) + parMois(a); });
    const l = tous.filter(a => cherche(a.nom, a.compte, a.note)).map(a => ({ a, p: prochaine(a) }))
      .sort((x, y) => (x.p || "9999").localeCompare(y.p || "9999"));
    // Réglage « Total abonnements » : par mois ou par an en gros
    const tot = reglages.totalAbos === "an" ? `${eur(Math.round(total * 12))}</big><span class="sub">par an · ${eur(total)} par mois` : `${eur(total)}</big><span class="sub">par mois · ${eur(Math.round(total * 12))} par an`;
    const tete = `<div class="tot"><big>${tot}</span></div>
      ${Object.keys(parCompte).length > 1 || !parCompte["Sans compte"] ? `<div class="comptes">${Object.entries(parCompte).sort((a, b) => tri(a[0], b[0])).map(([c, v]) => `<span>${echapper(c)} ${eur(v)}</span>`).join("")}</div>` : ""}
      ${sec("Par échéance")}`;
    if (!l.length) return tete + vide("Aucun résultat.");
    const offreTxt = a => `${a.offre.prix ? eur(a.offre.prix) + " " + FREQS[a.freq].replace("par ", "/ ") : "Essai gratuit"} jusqu’au ${dateCourte(a.offre.fin)}`;
    if (BUREAU.matches) return tete + tableau(["Abonnement", "Compte", "Prix", "Par mois", "Échéance", "Offre en cours"], l.map(({ a, p }) => {
      const o = offreActive(a);
      return { col: "abos", id: a.id, cases: [`<b>${echapper(a.nom)}</b>`, echapper(a.compte), `<span class="prix">${eur(prixActuel(a))}</span> <span class="sub">${FREQS[a.freq].replace("par ", "/ ")}</span>`, eur(parMois(a)), p ? dateLongue(p) : "",
        o ? `<span class="${urg(joursAvant(a.offre.fin))}">${a.offre.prix ? eur(a.offre.prix) : "Gratuit"} jusqu’au ${dateCourte(a.offre.fin)}</span> <span class="sub">→ ${eur(a.prix)}</span>` : ""] };
    }), ["nw", "nw", "num", "num", "nw", "nw"]);
    return tete + l.map(({ a, p }) => {
      const o = offreActive(a);
      const sous = o ? `<span class="${urg(joursAvant(a.offre.fin))}">${offreTxt(a)}</span>` : echapper(a.compte);
      return `<button class="li" type="button" ${ouvre("abos", a.id)}><span class="t"><b>${echapper(a.nom)}</b><span class="sub" style="display:block">${sous || "&nbsp;"}</span></span>
        <span class="dl">${eur(prixActuel(a))}<small>${o ? "puis " + eur(a.prix) : FREQS[a.freq].replace("par ", "/ ") + (p ? " · " + dateCourte(p) : "")}</small></span></button>`;
    }).join("");
  }
};
// Blocs (sections) : les uns sous les autres sur le tel, en colonnes sur PC
const colonnes = (blocs, cls) => `<div class="colonnes ${cls}">${blocs.map(b => `<div class="bloc">${b}</div>`).join("")}</div>`;
// Tableau PC : une ligne = un élément, clic = fiche
const tableau = (entetes, lignes, cls) => `<table class="tab"><thead><tr>${entetes.map((e, i) => `<th class="${cls[i]}">${e}</th>`).join("")}</tr></thead>
  <tbody>${lignes.map(l => `<tr ${ouvre(l.col, l.id)} tabindex="0">${l.cases.map((c, i) => `<td class="${cls[i]}">${c}</td>`).join("")}</tr>`).join("")}</tbody></table>`;

// ---------- Couches (pop-up, écrans) et bouton Retour d'Android ----------
// Chaque couche ouverte ajoute une étape à l'historique : le geste Retour la ferme.
let couche = null;            // { type: "fiche"|"form", col, id }
const pile = [];
let rechargerApres = false;   // nouvelle version arrivée pendant qu'une fiche était ouverte

function empiler(fermer) { pile.push(fermer); history.pushState({ caddie: pile.length }, ""); }
function depiler() { history.back(); }
addEventListener("popstate", () => {
  const f = pile.pop();
  if (f) f();
  if (!pile.length && rechargerApres) location.reload();
});

function ouvrirPop(html) {
  const v = $("voile");
  const dejaOuvert = !v.hidden;
  $("pop").innerHTML = html;
  $("pop").querySelector(".pop-c")?.scrollTo(0, 0);
  if (!dejaOuvert) {
    v.hidden = false;
    empiler(() => { v.hidden = true; couche = null; brouillon = null; });
  }
}

// ---------- 5. Fiches ----------
function ouvrirFiche(col, id) {
  if (!data[col].has(id)) return;
  couche = { type: "fiche", col, id };
  ouvrirPop(FICHES[col](data[col].get(id)));
}
function rafraichirFiche() {
  const { col, id } = couche;
  if (!data[col].has(id)) { depiler(); return; }
  $("pop").innerHTML = FICHES[col](data[col].get(id));
}

const teteFiche = titre => `<div class="pop-tete"><h2>${echapper(titre)}</h2>
  <button class="bi" type="button" data-action="menu" aria-label="Plus d'actions">${ic("plus-actions")}</button>
  <button class="bi x" type="button" data-action="fermer" aria-label="Fermer">${ic("fermer")}</button></div>`;
const ligneTexte = (lab, val) => val ? `<div class="ligne"><span class="t"><span class="sub">${lab}</span><br>${val}</span></div>` : "";
const lienExt = (url, contenu, cls = "") => url ? `<a class="ligne ${cls}" href="${echapper(lienSur(url))}" target="_blank" rel="noopener">${contenu}${ic("lien")}</a>` : `<div class="ligne ${cls}">${contenu}</div>`;
const bas = boutons => boutons ? `<div class="bas">${boutons}</div>` : "";

const FICHES = {
  bons(b) {
    const j = b.expire ? joursAvant(b.expire) : null;
    return teteFiche(b.magasin) + `<div class="pop-c">
      <div class="gros"><big>${echapper(b.valeur)}</big>${j != null ? `<span class="sub ${urg(j)}">${j === 0 ? "expire aujourd’hui" : `expire dans ${j} j`} · ${dateLongue(b.expire)}</span>` : ""}</div>
      ${b.condition || b.code || b.note ? `<div class="psec">Détails</div>` : ""}
      ${ligneTexte("Conditions", echapper(b.condition))}
      ${b.code ? `<div class="ligne"><span class="t"><span class="sub">Code</span><br><span class="code">${echapper(b.code)}</span></span></div>` : ""}
      ${b.note ? `<div class="texte-libre">${echapper(b.note)}</div>` : ""}
    </div>` + bas(`${b.code ? `<button class="btn" type="button" data-action="copier-code">${ic("copier")}Code</button>` : ""}<button class="btn plein" type="button" data-action="utilise">${ic("coche")}Utilisé</button>`);
  },
  plans(p) {
    const o = occurrence(p);
    return teteFiche(p.magasin) + `<div class="pop-c">
      <div class="gros"><big>${echapper(p.offre)}</big><span class="sub">${TYPES_COURT[p.type]}</span></div>
      <div class="psec">Détails</div>
      ${ligneTexte(p.type === "cashback" ? "Via" : "Quand / conditions", echapper(p.quand))}
      ${p.rappel.mode ? ligneTexte("Rappel", texteRappel(p.rappel) + (o ? ` · prochaine fois ${o.dans === 0 ? "aujourd’hui" : dateLongue(isoDe(o.debut))}` : "")) : ""}
      ${p.note ? `<div class="texte-libre">${echapper(p.note)}</div>` : ""}
    </div>` + bas(p.lien ? `<a class="btn plein" href="${echapper(lienSur(p.lien))}" target="_blank" rel="noopener">${ic("lien")}Ouvrir</a>` : "");
  },
  envies(e) {
    const best = prixOptions(e).length > 1 ? meilleurPrix(e) : null;
    const meta = [e.prio === 3 ? "Prioritaire" : "", e.offrir ? `<span class="pour">pour ${echapper(e.pour || "offrir")}${e.occasion ? " · " + echapper(e.occasion) : ""}</span>` : ""].filter(Boolean).join(" · ");
    return teteFiche(e.nom) + `<div class="pop-c">
      ${meta ? `<div class="meta sub">${meta}</div>` : ""}
      ${e.options.length ? `<div class="psec">Options</div>` + e.options.map(x => lienExt(x.lien,
        `<span class="t"><b>${echapper(x.nom || x.magasin)}</b>${x.nom && x.magasin ? " · " + echapper(x.magasin) : ""}${x.note ? `<span class="sub" style="display:block">${echapper(x.note)}</span>` : ""}</span>${x.prix != null ? `<span class="prix">${eur(x.prix)}</span>` : ""}`,
        x.prix != null && x.prix === best ? "best" : "")).join("") : ""}
      ${lienExt(e.comparateur || idealo(e.nom), `${ic("balance")}<span class="t">Comparer les prix</span><span class="sub">${e.comparateur ? echapper(new URL(lienSur(e.comparateur)).hostname.replace("www.", "")) : "idealo"}</span>`, "comp")}
      ${e.reflexion ? `<div class="psec">Réflexion</div><div class="texte-libre">${echapper(e.reflexion)}</div>` : ""}
    </div>` + bas(`<button class="btn" type="button" data-action="ajout-option">${ic("plus")}Option</button><button class="btn plein" type="button" data-action="achete">${ic("coche")}Acheté</button>`);
  },
  abos(a) {
    const p = prochaine(a), o = offreActive(a);
    return teteFiche(a.nom) + `<div class="pop-c">
      <div class="gros"><big>${eur(prixActuel(a))}</big><span class="sub">${FREQS[a.freq]}</span></div>
      ${o ? `<div class="meta sub ${urg(joursAvant(a.offre.fin))}">${a.offre.prix ? "Tarif réduit" : "Essai gratuit"} jusqu’au ${dateLongue(a.offre.fin)}, puis ${eur(a.prix)}</div>` : ""}
      <div class="psec">Détails</div>
      ${ligneTexte("Prochaine échéance", p ? dateLongue(p) : "")}
      ${ligneTexte("Compte", echapper(a.compte))}
      ${a.note ? `<div class="texte-libre">${echapper(a.note)}</div>` : ""}
    </div>` + bas(a.lien ? `<a class="btn plein" href="${echapper(lienSur(a.lien))}" target="_blank" rel="noopener">${ic("lien")}Gérer / résilier</a>` : "");
  }
};

function ouvrirMenu() {
  fermerMenu();
  const m = document.createElement("div");
  m.className = "menu"; m.id = "menu";
  m.innerHTML = `<button type="button" data-action="modifier">Modifier</button><button type="button" class="danger" data-action="supprimer">Supprimer</button>`;
  $("pop").appendChild(m);
}
function fermerMenu() { $("menu")?.remove(); }

// ---------- 6. Formulaires Modifier ----------
let brouillon = null;
const NOUVEAU = { bons: "Nouveau bon", plans: "Nouveau bon plan", envies: "Nouvelle envie", abos: "Nouvel abonnement" };

function ouvrirFormulaire(col, id, optionEnPlus) {
  const existant = id && data[col].get(id);
  brouillon = existant ? structuredClone(existant) : NORMALISER[col]({});
  if (!existant && col === "envies") brouillon.options = [];
  if (optionEnPlus || (col === "envies" && !brouillon.options.length)) brouillon.options.push({ nom: "", magasin: "", prix: null, lien: "", note: "" });
  couche = { type: "form", col, id: existant ? id : null };
  ouvrirPop(htmlForm(col, existant ? "Modifier" : NOUVEAU[col]));
  if (!existant) setTimeout(() => $("pop").querySelector("input")?.focus(), 60);
  if (optionEnPlus) setTimeout(() => { const l = $("pop").querySelectorAll(".opt-ed"); l[l.length - 1]?.querySelector("input")?.focus(); }, 60);
}

const champ = (lab, html, cls = "") => `<div class="chp ${cls}"><label>${lab}</label>${html}</div>`;
const entree = (id, val, attrs = "") => `<input id="${id}" value="${echapper(val ?? "")}" ${attrs}>`;
const seg = (nom, choix, actuel) => `<div class="seg" role="group">${Object.entries(choix).map(([k, v]) => `<button type="button" data-seg="${nom}" data-val="${k}" aria-pressed="${String(actuel) === k}">${v}</button>`).join("")}</div>`;
const listeMagasins = () => `<datalist id="dl-magasins">${[...new Set([...data.bons.values(), ...data.plans.values()].map(x => x.magasin).filter(Boolean))].sort(tri).map(m => `<option value="${echapper(m)}">`).join("")}</datalist>`;

function htmlForm(col, titre) {
  const b = brouillon;
  const tete = `<div class="pop-tete"><h2>${titre}</h2>
    <button class="bi sauver" type="button" data-action="enregistrer" aria-label="Enregistrer">${ic("disquette")}</button>
    <button class="bi x" type="button" data-action="fermer" aria-label="Fermer">${ic("fermer")}</button></div>`;
  let corps = "";
  if (col === "bons") corps =
    champ("Magasin", entree("f-magasin", b.magasin, 'list="dl-magasins"')) + listeMagasins() +
    `<div class="chp duo"><div><label>Valeur</label>${entree("f-valeur", b.valeur, 'placeholder="10 € ou -20 %"')}</div><div><label>Expire le</label>${entree("f-expire", b.expire, 'type="date"')}</div></div>` +
    champ("Conditions", entree("f-condition", b.condition, 'placeholder="dès 50 €, en ligne…"')) +
    champ("Code", entree("f-code", b.code)) +
    champ("Note", `<textarea id="f-note" rows="2">${echapper(b.note)}</textarea>`);
  if (col === "plans") corps =
    champ("Type", seg("type", TYPES_COURT, b.type)) +
    champ("Magasin / site", entree("f-magasin", b.magasin, 'list="dl-magasins"')) + listeMagasins() +
    champ("Offre", entree("f-offre", b.offre, 'placeholder="4 pour 3, 4 %, livraison offerte…"')) +
    champ(b.type === "cashback" ? "Via" : "Quand / conditions", entree("f-quand", b.quand, `placeholder="${b.type === "cashback" ? "iGraal, Poulpeo, ma banque…" : "le mardi, dès 25 €…"}"`)) +
    champ("Rappel sur l’accueil", `<select id="f-rappel">${Object.entries(MODES_RAPPEL).map(([k, v]) => `<option value="${k}"${b.rappel.mode === k ? " selected" : ""}>${v}</option>`).join("")}</select>`) +
    `<div class="chp rappel${b.rappel.mode === "semaine" ? " on" : ""}" data-rappel="semaine"><label>Jour</label><select id="f-jour">${JOURS.map((j, i) => [j, i]).slice(1).concat([["dimanche", 0]]).map(([j, i]) => `<option value="${i}"${b.rappel.jour === i ? " selected" : ""}>${j}</option>`).join("")}</select></div>` +
    `<div class="chp duo rappel${b.rappel.mode === "mois" ? " on" : ""}" data-rappel="mois"><div><label>Du (jour du mois)</label>${entree("f-du", b.rappel.du, 'type="number" min="1" max="28" inputmode="numeric"')}</div><div><label>Au</label>${entree("f-au", b.rappel.au, 'type="number" min="1" max="31" inputmode="numeric"')}</div></div>` +
    champ("Lien", entree("f-lien", b.lien, 'type="url" placeholder="https://"')) +
    champ("Note", `<textarea id="f-note" rows="2">${echapper(b.note)}</textarea>`);
  if (col === "envies") corps =
    champ("Nom", entree("f-nom", b.nom)) +
    champ("Priorité", seg("prio", { 3: "Prioritaire", 2: "Envie", 1: "Un jour" }, b.prio)) +
    champ("Pour", seg("offrir", { moi: "Moi", offrir: "Offrir" }, b.offrir ? "offrir" : "moi")) +
    `<div class="chp duo" id="bloc-offrir"${b.offrir ? "" : " hidden"}><div><label>À qui</label>${entree("f-pour", b.pour)}</div><div><label>Occasion</label>${entree("f-occasion", b.occasion, 'placeholder="Noël, anniversaire…"')}</div></div>` +
    `<div class="psec">Options</div><div id="f-options">${htmlOptions()}</div>
     <button class="ajout-opt" type="button" data-action="ajout-ligne">${ic("plus")}Option</button>` +
    champ("Lien comparateur", entree("f-comparateur", b.comparateur, 'type="url" placeholder="vide = recherche idealo"')) +
    champ("Réflexion", `<textarea id="f-reflexion" rows="3">${echapper(b.reflexion)}</textarea>`);
  if (col === "abos") corps =
    champ("Nom", entree("f-nom", b.nom)) +
    `<div class="chp duo"><div><label>Prix normal (€)</label>${entree("f-prix", b.prix ?? "", 'inputmode="decimal"')}</div><div><label>Fréquence</label><select id="f-freq">${Object.entries(FREQS).map(([k, v]) => `<option value="${k}"${b.freq === k ? " selected" : ""}>${v}</option>`).join("")}</select></div></div>` +
    `<div class="chp duo"><div><label>Prochaine échéance</label>${entree("f-echeance", b.echeance, 'type="date"')}</div><div><label>Compte</label><select id="f-compte"><option value="">—</option>${[...new Set([...comptes, b.compte].filter(Boolean))].map(c => `<option${c === b.compte ? " selected" : ""}>${echapper(c)}</option>`).join("")}</select></div></div>` +
    champ("Offre en cours (essai, tarif réduit)", seg("offre", { non: "Non", oui: "Oui" }, b.offre ? "oui" : "non")) +
    `<div class="chp duo" id="bloc-offre"${b.offre ? "" : " hidden"}><div><label>Prix pendant l’offre</label>${entree("f-offre-prix", b.offre ? b.offre.prix : "", 'inputmode="decimal" placeholder="0 = gratuit"')}</div><div><label>Fin de l’offre</label>${entree("f-offre-fin", b.offre ? b.offre.fin : "", 'type="date"')}</div></div>` +
    champ("Lien (gérer / résilier)", entree("f-lien", b.lien, 'type="url" placeholder="https://"')) +
    champ("Note", `<textarea id="f-note" rows="2">${echapper(b.note)}</textarea>`);
  return tete + `<form class="pop-c" id="formulaire" novalidate>${corps}<p class="erreur" id="f-erreur" hidden style="margin:8px 16px 0;text-align:left"></p></form>`;
}

function htmlOptions() {
  return brouillon.options.map((x, i) => `<div class="opt-ed" data-i="${i}">
    <input data-o="nom" value="${echapper(x.nom)}" placeholder="Modèle" aria-label="Modèle">
    <input data-o="magasin" value="${echapper(x.magasin)}" placeholder="Magasin" aria-label="Magasin">
    <input data-o="prix" value="${x.prix ?? ""}" placeholder="Prix" inputmode="decimal" aria-label="Prix">
    <button class="del" type="button" data-action="retirer-ligne" data-i="${i}" aria-label="Retirer">${ic("fermer")}</button>
    <input class="large" data-o="lien" value="${echapper(x.lien)}" placeholder="Lien" type="url" aria-label="Lien">
    <input class="large" data-o="note" value="${echapper(x.note)}" placeholder="Note" aria-label="Note">
  </div>`).join("");
}
function lireOptions() {
  if (!$("f-options")) return;
  brouillon.options = [...$("f-options").querySelectorAll(".opt-ed")].map(l => {
    const v = k => l.querySelector(`[data-o="${k}"]`).value.trim();
    return { nom: v("nom"), magasin: v("magasin"), prix: nombre(v("prix")), lien: v("lien"), note: v("note") };
  });
}

function lireFormulaire() {
  const v = id => $(id) ? $(id).value.trim() : "";
  const b = brouillon, col = couche.col;
  if (col === "bons") Object.assign(b, { magasin: v("f-magasin"), valeur: v("f-valeur"), expire: v("f-expire"), condition: v("f-condition"), code: v("f-code"), note: v("f-note") });
  if (col === "plans") Object.assign(b, {
    magasin: v("f-magasin"), offre: v("f-offre"), quand: v("f-quand"), lien: v("f-lien"), note: v("f-note"),
    rappel: { mode: v("f-rappel"), jour: Number(v("f-jour")) || 0, du: Number(v("f-du")) || 1, au: Number(v("f-au")) || Number(v("f-du")) || 1 }
  });
  if (col === "envies") { lireOptions(); Object.assign(b, { nom: v("f-nom"), pour: v("f-pour"), occasion: v("f-occasion"), comparateur: v("f-comparateur"), reflexion: v("f-reflexion") }); }
  if (col === "abos") Object.assign(b, {
    nom: v("f-nom"), prix: nombre(v("f-prix")), freq: v("f-freq"), echeance: v("f-echeance"), compte: v("f-compte"), lien: v("f-lien"), note: v("f-note"),
    offre: b.offre ? { prix: nombre(v("f-offre-prix")) ?? 0, fin: v("f-offre-fin") } : null
  });
}

function validerFormulaire() {
  lireFormulaire();
  const b = brouillon, col = couche.col, err = $("f-erreur");
  const manque = { bons: !b.magasin && "Indique le magasin.", plans: !b.magasin && "Indique le magasin ou le site.", envies: !b.nom && "Indique un nom.", abos: !b.nom && "Indique un nom." }[col]
    || (col === "abos" && b.offre && !b.offre.fin && "Indique la fin de l’offre.");
  if (manque) { err.textContent = manque; err.hidden = false; return; }
  const o = enregistrer(col, b);
  ouvrirFiche(col, o.id);
}

// ---------- Message « Annuler » ----------
let minuteurToast = null;
function toast(texte, bouton, action) {
  $("toast-texte").textContent = texte;
  $("toast-btn").hidden = !bouton;
  $("toast-btn").textContent = bouton || "";
  $("toast-btn").onclick = () => { $("toast").hidden = true; action && action(); };
  $("toast").hidden = false;
  clearTimeout(minuteurToast);
  minuteurToast = setTimeout(() => { $("toast").hidden = true; }, 5000);
}

function retirerAvecAnnuler(col, message) {
  const o = data[col].get(couche.id);
  depiler();
  supprimer(col, o.id);
  toast(message, "Annuler", () => enregistrer(col, o));
}

// ---------- 7. Réglages ----------
function ouvrirEcran(id) {
  const e = $(id);
  e.hidden = false;
  empiler(() => { e.hidden = true; });
  majReglages();
}
// Écran dessiné par reglages-communs.js (même ordre partout), avec les classes de Caddie
ReglagesCommuns.init({
  appli: NOM_APPLI, nom: "Caddie", version: VERSION,
  classes: { titre: "groupe-titre", groupe: "groupe", ligne: "rangee", valeur: "valeur", segments: "seg",
    boutons: "rangee rangee-boutons", bouton: "btn", tete: "plein-tete", teteTitre: "", retour: "bi", corps: "plein-corps", panneau: "" },
  icone: nom => nom === "chevron" ? ic("chevron", "ic chevron") : "",
  theme: { lire: () => reglages.theme, changer: v => { changerReglage("theme", v); window.appliquerTheme(v); } },
  notes: () => { if (peutEcrire()) NotesIdees.ouvrir(idees, enregistrerIdees); },
  excel: { exporter, importer: () => $("fichier-import").click() },
  compte: { info: () => texteCompte, synchro: $("bloc-synchro"), deconnecter: MODE_DEMO ? null : () => { if (auth) signOut(auth); depiler(); } },
  reinit: { cles: ["caddie-reglages"] },
  pret: () => MODE_DEMO || !!refDonnees,
  apres: () => majSynchro()
});
const regl = (cle, apres = dessiner) => ({ lire: () => reglages[cle], changer: v => { changerReglage(cle, v); apres(); } });
function dessinerReglages() {
  ReglagesCommuns.dessiner($("reglages-communs"), {
    avant: [{ titre: "Caddie", lignes: [
      { nom: "Au démarrage", liste: [["derniere", "Dernière ouverte"], ...Object.entries(NOMS_RUB)], ...regl("demarrage", () => {}) },
      { nom: "Alerte bons", nombre: { min: 1, max: 90, unite: "j avant" }, ...regl("alerteBons") },
      { nom: "Rappel abonnement", nombre: { min: 0, max: 60, unite: "j avant" }, ...regl("rappelAbos") },
      { nom: "Total abonnements", choix: [["mois", "Par mois"], ["an", "Par an"]], ...regl("totalAbos") },
      { nom: "Comptes de paiement", valeur: comptes.length ? String(comptes.length) : "", ouvrir: () => ouvrirEcran("ecran-comptes") }
    ] }],
    affichage: [
      { element: $("bloc-couleurs") },
      { nom: "Animations", choix: [["completes", "Complètes"], ["simples", "Simples"]],
        ...regl("animations", () => document.documentElement.classList.toggle("anim-simples", reglages.animations === "simples")) }
    ]
  });
}
function majReglages() {
  if (!$("reglages-communs").contains(document.activeElement)) dessinerReglages();   // pas pendant une saisie
  $("val-couleurs").innerHTML = Object.keys(RUBRIQUES).map(k => `<i style="background:${reglages.couleurs[k]}"></i>`).join("");
  $("liste-couleurs").innerHTML = Object.keys(RUBRIQUES).map(k => `<div class="nom-rub">${NOMS_RUB[k]}</div>
    <div class="nuancier">${NUANCIER.map(c => `<button type="button" data-couleur-rub="${k}" data-c="${c}" style="background:${c}" aria-label="${c}" aria-pressed="${reglages.couleurs[k] === c}"></button>`).join("")}</div>`).join("");
  $("liste-comptes").innerHTML = comptes.length ? comptes.map((c, i) => `<div class="rangee"><span>${echapper(c)}</span>
    <button class="bi" type="button" data-retirer-compte="${i}" aria-label="Retirer ${echapper(c)}">${ic("corbeille")}</button></div>`).join("")
    : `<div class="rangee"><span class="sub">Aucun compte.</span></div>`;
}

// ---------- 8. Excel ----------
const dateExcel = iso => iso ? new Date(Date.UTC(...iso.split("-").map((n, i) => Number(n) - (i === 1 ? 1 : 0)))) : null;
const lienExcel = u => u ? { text: u, hyperlink: lienSur(u) } : "";
const FEUILLES = {
  bons: { nom: "Bons", cols: [
    { header: "Magasin", key: "magasin", width: 20 }, { header: "Valeur", key: "valeur", width: 10 },
    { header: "Expire le", key: "expire", width: 12, date: 1 }, { header: "Conditions", key: "condition", width: 24 },
    { header: "Code", key: "code", width: 16 }, { header: "Note", key: "note", width: 36 }, { header: "Id", key: "id", width: 12 }] },
  plans: { nom: "Bons plans", cols: [
    { header: "Type", key: "type", width: 12 }, { header: "Magasin", key: "magasin", width: 20 }, { header: "Offre", key: "offre", width: 20 },
    { header: "Quand / via", key: "quand", width: 24 }, { header: "Rappel", key: "mode", width: 20 }, { header: "Jour", key: "jour", width: 11 },
    { header: "Du", key: "du", width: 6 }, { header: "Au", key: "au", width: 6 }, { header: "Lien", key: "lien", width: 30 },
    { header: "Note", key: "note", width: 30 }, { header: "Id", key: "id", width: 12 }] },
  envies: { nom: "Wishlist", cols: [
    { header: "Nom", key: "nom", width: 26 }, { header: "Priorité", key: "prio", width: 12 }, { header: "Pour", key: "offrir", width: 9 },
    { header: "À qui", key: "pour", width: 14 }, { header: "Occasion", key: "occasion", width: 14 },
    { header: "Comparateur", key: "comparateur", width: 30 }, { header: "Réflexion", key: "reflexion", width: 50 }, { header: "Id", key: "id", width: 12 }] },
  options: { nom: "Options", cols: [
    { header: "Envie", key: "envie", width: 24 }, { header: "Modèle", key: "nom", width: 20 }, { header: "Magasin", key: "magasin", width: 18 },
    { header: "Prix", key: "prix", width: 10 }, { header: "Lien", key: "lien", width: 30 }, { header: "Note", key: "note", width: 30 },
    { header: "Id envie", key: "idEnvie", width: 12 }] },
  abos: { nom: "Abonnements", cols: [
    { header: "Nom", key: "nom", width: 20 }, { header: "Prix", key: "prix", width: 10 }, { header: "Fréquence", key: "freq", width: 14 },
    { header: "Prochaine échéance", key: "echeance", width: 14, date: 1 }, { header: "Compte", key: "compte", width: 16 },
    { header: "Prix pendant l'offre", key: "offrePrix", width: 12 }, { header: "Fin de l'offre", key: "offreFin", width: 13, date: 1 },
    { header: "Lien", key: "lien", width: 30 }, { header: "Note", key: "note", width: 30 }, { header: "Id", key: "id", width: 12 }] },
  comptes: { nom: "Comptes", cols: [{ header: "Compte", key: "compte", width: 24 }] }
};

async function exporter() {
  try {
    const ExcelJS = await chargerExcelJS();
    const classeur = new ExcelJS.Workbook();
    const L = {
      bons: [...data.bons.values()].sort((a, b) => (a.expire || "9999").localeCompare(b.expire || "9999")).map(b => ({ ...b, expire: dateExcel(b.expire) })),
      plans: [...data.plans.values()].map(p => ({ ...p, type: TYPES_COURT[p.type], mode: MODES_RAPPEL[p.rappel.mode], jour: p.rappel.mode === "semaine" ? JOURS[p.rappel.jour] : "",
        du: p.rappel.mode === "mois" ? p.rappel.du : "", au: p.rappel.mode === "mois" ? p.rappel.au : "", lien: lienExcel(p.lien) })),
      envies: [...data.envies.values()].sort((a, b) => b.prio - a.prio || tri(a.nom, b.nom)).map(e => ({ ...e, prio: PRIOS[e.prio], offrir: e.offrir ? "Offrir" : "Moi", comparateur: lienExcel(e.comparateur) })),
      options: [...data.envies.values()].flatMap(e => e.options.map(x => ({ ...x, prix: x.prix ?? "", lien: lienExcel(x.lien), envie: e.nom, idEnvie: e.id }))),
      abos: [...data.abos.values()].map(a => ({ ...a, freq: FREQS[a.freq], echeance: dateExcel(prochaine(a)),
        offrePrix: a.offre ? a.offre.prix : "", offreFin: a.offre ? dateExcel(a.offre.fin) : null, lien: lienExcel(a.lien) })),
      comptes: comptes.map(c => ({ compte: c }))
    };
    Object.entries(FEUILLES).forEach(([k, f]) => {
      const ws = ajouterFeuille(classeur, f.nom, f.cols.map(({ date, ...c }) => c), L[k]);
      f.cols.forEach(c => { if (c.date) ws.getColumn(c.key).numFmt = "dd/mm/yyyy"; });
      ["note", "reflexion"].forEach(n => { if (f.cols.some(c => c.key === n)) ws.getColumn(n).eachCell((c, i) => { if (i > 1) c.alignment = { vertical: "top", wrapText: true }; }); });
    });
    await telechargerClasseur(classeur, NOM_APPLI);
    return true;
  } catch (e) { console.error(e); toast("Export impossible : " + e.message); return false; }
}

// Lecture « brute » : garde les vraies dates et les liens
function valeurCellule(v) {
  if (v == null) return "";
  if (v instanceof Date) return `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`;
  if (typeof v === "object") return v.hyperlink || v.text || (v.richText ? v.richText.map(r => r.text).join("") : "") || (v.result != null ? String(v.result) : "");
  return String(v).trim();
}
const dateDepuisTexte = t => {
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  const m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return m ? `${m[3]}-${pad(m[2])}-${pad(m[1])}` : "";
};
const cleDe = (objet, lib) => Object.keys(objet).find(k => simple(objet[k]) === simple(lib));

function lignesDe(classeur, nom) {
  const ws = classeur.getWorksheet(nom);
  if (!ws) return null;
  const entetes = [];
  ws.getRow(1).eachCell((c, i) => { entetes[i] = simple(String(c.text).trim()); });
  const lignes = [];
  ws.eachRow((rang, n) => {
    if (n === 1) return;
    const o = {};
    entetes.forEach((h, i) => { if (h) o[h] = valeurCellule(rang.getCell(i).value); });
    if (Object.values(o).some(Boolean)) lignes.push(o);
  });
  return lignes;
}

async function importer(fichier) {
  if (!peutEcrire()) return;
  try {
    const cl = await lireClasseur(fichier);
    const g = (o, h) => o[simple(h)] || "";
    const nouveaux = { bons: [], plans: [], envies: [], abos: [] };
    (lignesDe(cl, "Bons") || []).forEach(o => g(o, "Magasin") && nouveaux.bons.push(NORMALISER.bons({
      id: g(o, "Id") || undefined, magasin: g(o, "Magasin"), valeur: g(o, "Valeur"), expire: dateDepuisTexte(g(o, "Expire le")),
      condition: g(o, "Conditions"), code: g(o, "Code"), note: g(o, "Note") })));
    (lignesDe(cl, "Bons plans") || []).forEach(o => g(o, "Magasin") && nouveaux.plans.push(NORMALISER.plans({
      id: g(o, "Id") || undefined, type: cleDe(TYPES_COURT, g(o, "Type")) || "promo", magasin: g(o, "Magasin"), offre: g(o, "Offre"),
      quand: g(o, "Quand / via"), lien: g(o, "Lien"), note: g(o, "Note"),
      rappel: { mode: cleDe(MODES_RAPPEL, g(o, "Rappel")) || "", jour: Math.max(0, JOURS.findIndex(j => simple(j) === simple(g(o, "Jour")))), du: g(o, "Du"), au: g(o, "Au") } })));
    const opts = {};
    (lignesDe(cl, "Options") || []).forEach(o => { const id = g(o, "Id envie"); if (id) (opts[id] = opts[id] || []).push({ nom: g(o, "Modèle"), magasin: g(o, "Magasin"), prix: g(o, "Prix"), lien: g(o, "Lien"), note: g(o, "Note") }); });
    (lignesDe(cl, "Wishlist") || []).forEach(o => {
      if (!g(o, "Nom")) return;
      const id = g(o, "Id") || nouvelId();
      nouveaux.envies.push(NORMALISER.envies({
        id, nom: g(o, "Nom"), prio: cleDe(PRIOS, g(o, "Priorité")) || 2, offrir: simple(g(o, "Pour")) === "offrir",
        pour: g(o, "À qui"), occasion: g(o, "Occasion"), comparateur: g(o, "Comparateur"), reflexion: g(o, "Réflexion"),
        options: opts[id] || (data.envies.get(id) || {}).options || [] }));
    });
    (lignesDe(cl, "Abonnements") || []).forEach(o => g(o, "Nom") && nouveaux.abos.push(NORMALISER.abos({
      id: g(o, "Id") || undefined, nom: g(o, "Nom"), prix: g(o, "Prix"), freq: cleDe(FREQS, g(o, "Fréquence")) || "mois",
      echeance: dateDepuisTexte(g(o, "Prochaine échéance")), compte: g(o, "Compte"), lien: g(o, "Lien"), note: g(o, "Note"),
      offre: dateDepuisTexte(g(o, "Fin de l'offre")) ? { prix: g(o, "Prix pendant l'offre") || 0, fin: dateDepuisTexte(g(o, "Fin de l'offre")) } : null })));
    const cpt = lignesDe(cl, "Comptes");
    if (cpt) { comptes = [...new Set([...comptes, ...cpt.map(o => g(o, "Compte")).filter(Boolean)])]; enregistrerComptes(); }

    // Fusion : un élément du fichier remplace celui de même Id, les autres restent
    let n = 0;
    for (const col of COLS) {
      nouveaux[col].forEach(o => data[col].set(o.id, o));
      n += nouveaux[col].length;
      if (MODE_DEMO) continue;
      for (let i = 0; i < nouveaux[col].length; i += 400) {
        const lot = writeBatch(db);
        nouveaux[col].slice(i, i + 400).forEach(o => lot.set(doc(refsCol[col], o.id), o));
        await lot.commit().catch(erreurEcriture);
      }
    }
    if (MODE_DEMO) sauverDemo();
    dessiner();
    toast(`${n} élément${n > 1 ? "s" : ""} importé${n > 1 ? "s" : ""}`);
  } catch (e) { console.error(e); toast("Import impossible : " + e.message); }
}

// ---------- 9. Clics ----------
document.addEventListener("click", e => {
  const c = e.target.closest("button, a, tr[data-fiche]");
  if (!c) { if (!e.target.closest(".menu")) fermerMenu(); return; }
  const d = c.dataset;
  if (d.action !== "menu" && !c.closest(".menu")) fermerMenu();

  if (d.onglet) {
    if (d.onglet !== onglet) { onglet = d.onglet; changerReglage("onglet", onglet); recherche = ""; $("recherche").value = ""; $("barre-cherche").hidden = true; scrollTo(0, 0); }
    dessiner(); return;
  }
  if (d.fiche) return ouvrirFiche(d.fiche, d.id);
  if (d.filtre) { filtres[d.filtre] = d.val; dessiner(); return; }
  if (c.id === "btn-ajouter") return ouvrirFormulaire(onglet, null);
  if (c.id === "btn-chercher") { $("barre-cherche").hidden = false; $("recherche").focus(); return; }
  if (c.id === "btn-cherche-fermer") { recherche = ""; $("recherche").value = ""; $("barre-cherche").hidden = true; dessiner(); return; }

  if (d.ouvrir === "reglages") return ouvrirEcran("ecran-reglages");
  if (d.ouvrir === "couleurs") return ouvrirEcran("ecran-couleurs");
  if (d.ouvrir === "comptes") return ouvrirEcran("ecran-comptes");
  if (d.ouvrir === "notes") { if (peutEcrire()) NotesIdees.ouvrir(idees, enregistrerIdees); return; }
  if (c.hasAttribute("data-fermer")) return depiler();
  if (d.couleurRub) { reglages.couleurs[d.couleurRub] = d.c; changerReglage("couleurs", reglages.couleurs); majReglages(); dessiner(); return; }
  if (d.retirerCompte !== undefined) {
    if (!peutEcrire()) return;
    const nom = comptes[Number(d.retirerCompte)];
    comptes.splice(Number(d.retirerCompte), 1); enregistrerComptes(); majReglages();
    toast("Compte retiré", "Annuler", () => { comptes.push(nom); enregistrerComptes(); majReglages(); });
    return;
  }

  // Pop-up
  if (d.action === "fermer") return depiler();
  if (d.action === "menu") { $("menu") ? fermerMenu() : ouvrirMenu(); return; }
  if (d.action === "modifier") { fermerMenu(); return ouvrirFormulaire(couche.col, couche.id); }
  if (d.action === "supprimer") { fermerMenu(); return retirerAvecAnnuler(couche.col, "Élément supprimé"); }
  if (d.action === "utilise") return retirerAvecAnnuler("bons", "Bon utilisé");
  if (d.action === "achete") return retirerAvecAnnuler("envies", "Envie achetée");
  if (d.action === "ajout-option") return ouvrirFormulaire("envies", couche.id, true);
  if (d.action === "copier-code") {
    const code = data.bons.get(couche.id)?.code || "";
    navigator.clipboard.writeText(code).then(() => toast("Code copié"), () => toast(code));
    return;
  }
  if (d.action === "enregistrer") return validerFormulaire();
  if (d.action === "ajout-ligne") {
    lireOptions(); brouillon.options.push({ nom: "", magasin: "", prix: null, lien: "", note: "" });
    $("f-options").innerHTML = htmlOptions();
    $("f-options").lastElementChild.querySelector("input").focus();
    return;
  }
  if (d.action === "retirer-ligne") { lireOptions(); brouillon.options.splice(Number(d.i), 1); $("f-options").innerHTML = htmlOptions(); return; }
  if (d.seg) {
    c.parentElement.querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", x === c));
    if (d.seg === "type") {
      brouillon.type = d.val;
      const lab = $("f-quand").closest(".chp").querySelector("label");
      lab.textContent = d.val === "cashback" ? "Via" : "Quand / conditions";
    }
    if (d.seg === "prio") brouillon.prio = Number(d.val);
    if (d.seg === "offrir") { brouillon.offrir = d.val === "offrir"; $("bloc-offrir").hidden = !brouillon.offrir; }
    if (d.seg === "offre") { brouillon.offre = d.val === "oui" ? (brouillon.offre || { prix: 0, fin: "" }) : null; $("bloc-offre").hidden = !brouillon.offre; }
    return;
  }
});

document.addEventListener("change", e => {
  if (e.target.id === "f-rappel") document.querySelectorAll("[data-rappel]").forEach(b => b.classList.toggle("on", b.dataset.rappel === e.target.value));
});
$("voile").addEventListener("click", e => { if (e.target === $("voile")) depiler(); });
$("recherche").addEventListener("input", e => { recherche = e.target.value; dessiner(); });
$("btn-connexion").addEventListener("click", seConnecter);
$("fichier-import").addEventListener("change", e => { const f = e.target.files[0]; e.target.value = ""; if (f) importer(f); });
$("form-compte").addEventListener("submit", e => {
  e.preventDefault();
  if (!peutEcrire()) return;
  const nom = $("nouveau-compte").value.trim();
  if (nom && !comptes.includes(nom)) { comptes.push(nom); enregistrerComptes(); }
  $("nouveau-compte").value = ""; majReglages();
});
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && pile.length) { e.preventDefault(); depiler(); }
  if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && couche && couche.type === "form") validerFormulaire();
  if (e.key === "Enter" && e.target.closest("#formulaire") && e.target.tagName === "INPUT") e.preventDefault();
  // PC : Entrée ouvre la ligne de tableau ; « / » cherche ; « N » ajoute
  if (e.key === "Enter" && e.target.matches("tr[data-fiche]")) ouvrirFiche(e.target.dataset.fiche, e.target.dataset.id);
  if (pile.length || e.ctrlKey || e.metaKey || e.altKey || e.target.closest("input, textarea, select") || onglet === "accueil") return;
  if (e.key === "/") { e.preventDefault(); $("barre-cherche").hidden = false; $("recherche").focus(); }
  if (e.key === "n" || e.key === "N") { e.preventDefault(); ouvrirFormulaire(onglet, null); }
});

// Pop-up et clavier : le voile suit la partie visible de l'écran
function majVue() {
  const r = document.documentElement.style, v = window.visualViewport;
  if (v) { r.setProperty("--vv-haut", v.offsetTop + "px"); r.setProperty("--vv-h", v.height + "px"); }
  r.setProperty("--h-ecran", innerHeight + "px");
}
window.visualViewport?.addEventListener("resize", majVue);
window.visualViewport?.addEventListener("scroll", majVue);
addEventListener("resize", majVue);
majVue();

// Le jour change pendant que l'appli reste ouverte : on recalcule les « dans X j »
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") dessiner(); });

// ---------- Démarrage ----------
if ("serviceWorker" in navigator && location.protocol === "https:") {
  navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then(reg => {
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") reg.update().catch(() => {}); });
  }).catch(() => {});
  const avaitUneVersion = !!navigator.serviceWorker.controller;
  let dejaRecharge = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!avaitUneVersion || dejaRecharge) return;
    dejaRecharge = true;
    // Pas de rechargement pendant une saisie : on attend que tout soit fermé
    if (pile.length) rechargerApres = true; else location.reload();
  });
}

if (MODE_DEMO) demarrerDemo(); else demarrerFirebase();
