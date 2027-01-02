/**
 * APP.JS - Frontend statico (GitHub Pages) di Magazzino Cloud Pro.
 *
 * Struttura del file:
 *   1) Login Email + OTP (nuovo)
 *   2) callApi() + shim di google.script.run (nuovo) - permette al codice applicativo
 *      esistente (ex JavaScript.html), che chiamava google.script.run.withSuccessHandler
 *      (...).withFailureHandler(...).nomeFunzione(args), di continuare a funzionare
 *      SENZA MODIFICHE, semplicemente instradando quelle chiamate verso fetch() sul
 *      backend Apps Script pubblicato come API JSON.
 *   3) avviaApp_() - contiene la logica applicativa originale (tabs, form, tabelle,
 *      dashboard, modali, export, backup...), invariata rispetto alla versione
 *      precedente, ma eseguita solo DOPO che il login è andato a buon fine.
 */

(function () {
  'use strict';

  const CFG = window.MAGAZZINO_CONFIG || {};
  const STORAGE_KEY = 'mc_sessione';

  // ---------------------------------------------------------------------
  // 1) LOGIN EMAIL + OTP
  // ---------------------------------------------------------------------

  const loginScreen = document.getElementById('loginScreen');
  let vistaDaStoria_ = false; // vero mentre si segue Avanti/Indietro: non si aggiungono altre voci
  const loginStepEmail = document.getElementById('loginStepEmail');
  const loginStepOtp = document.getElementById('loginStepOtp');
  const loginStatus = document.getElementById('loginStatus');
  const formLoginEmail = document.getElementById('formLoginEmail');
  const formLoginOtp = document.getElementById('formLoginOtp');
  const btnInviaOtp = document.getElementById('btnInviaOtp');
  const btnVerificaOtp = document.getElementById('btnVerificaOtp');
  const btnCambiaEmail = document.getElementById('btnCambiaEmail');
  const btnRinviaOtp = document.getElementById('btnRinviaOtp');
  const btnLogout = document.getElementById('btnLogout');
  const appEl = document.getElementById('app');
  const topbarEl = document.querySelector('.topbar');

  let emailInAttesa = '';

  // v12.11: il backend segnala {bloccato:true} (5 codici errati: blocco di 15 minuti) o {limitato:true} (troppe richieste di
  // codice in 10 minuti) invece di far credere che la mail sia partita. Restituisce il testo da mostrare, o '' se tutto ok.
  function messaggioRichiestaOtp_(res) {
    if (res && res.bloccato) return 'Troppi tentativi errati: accesso bloccato per 15 minuti. Riprova più tardi.';
    if (res && res.complessivo) return 'In questo momento non si possono inviare altri codici: riprova tra un\'ora. Se ne hai appena ricevuto uno, puoi usarlo.';
    if (res && res.limitato) return 'Hai richiesto troppi codici: attendi qualche minuto prima di richiederne un altro (usa l\'ultimo ricevuto).';
    return '';
  }

  function mostraStatoLogin_(messaggio, tipo) {
    loginStatus.textContent = messaggio || '';
    loginStatus.className = 'status-msg' + (messaggio ? ' ' + (tipo || 'err') : '');
  }

  // Timeout per singola chiamata. Le azioni pesanti (backup e ripristino) hanno
  // un limite più alto; tutte le altre falliscono con un messaggio chiaro invece di
  // lasciare la UI in "caricamento" all'infinito.
  const TIMEOUT_DEFAULT_MS_ = 60 * 1000;
  const TIMEOUT_LETTURA_MS_ = 120 * 1000; // v12: letture (init/dashboard) più tolleranti: avvio a freddo di Apps Script + molti dati
  const TIMEOUT_LUNGO_MS_ = 5 * 60 * 1000;
  const AZIONI_LUNGHE_ = ['backupManuale', 'ripristinaBackup', 'anteprimaBackup'];
  // v12: azioni di sola lettura: timeout esteso e UN nuovo tentativo automatico se scadono o la
  // rete cade (sono sicure da ripetere; il secondo tentativo trova spesso cache già calde).
  const AZIONI_LETTURA_ = ['init', 'getDashboard', 'getGiacenze', 'getProdotti', 'getAlerts', 'getStoricoMovimenti', 'getLogo', 'getHome', 'elencoBackup', 'impostazioniBackup', 'anteprimaBackup', 'elencoRipristini'];
  const AZIONI_DI_SCRITTURA_ = ['eseguiCarico', 'eseguiScarico', 'salvaModificaArticolo', 'eliminaArticoloCompleto', 'salvaGiorniAvviso', 'salvaGiorniPriorita', 'salvaImpostazioniScadenza', 'ripristinaBackup'];

  function grezzoFetch_(action, params, richiedeToken) {
    const tentativo = () => grezzoFetchUnico_(action, params, richiedeToken);
    if (AZIONI_LETTURA_.indexOf(action) === -1) return tentativo();
    return tentativo().catch(err => {
      const msg = String((err && err.message) || '');
      const transitorio = (err && err.name === 'TypeError') || msg.indexOf('non ha risposto') !== -1 || msg.indexOf('Risposta non valida') === 0;
      if (!transitorio) throw err;
      return tentativo();
    });
  }

  function grezzoFetchUnico_(action, params, richiedeToken) {
    const sessione = leggiSessione_();
    const body = Object.assign(
      { action: action, appKey: CFG.APP_KEY },
      richiedeToken ? { token: sessione ? sessione.token : null } : {},
      params || {}
    );
    // v12.1: config.js ancora con i segnaposto (succede sovrascrivendolo con quello dello zip).
    if (!CFG.API_URL || String(CFG.API_URL).indexOf('INSERISCI-QUI') !== -1) {
      return Promise.reject(new Error('Configurazione mancante: in config.js API_URL non è l\'URL /exec del Web App Apps Script. Inserisci il tuo URL e ricarica la pagina (Ctrl+F5).'));
    }
    // v12.10: stessa guardia per l'App-Key (il backend rifiuta comunque il segnaposto di default).
    if (!CFG.APP_KEY || String(CFG.APP_KEY).indexOf('SOSTITUISCI') !== -1) {
      return Promise.reject(new Error('Configurazione mancante: in config.js APP_KEY è ancora il segnaposto. Inserisci la stessa App-Key impostata in Auth.js (APP_KEY_) e ricarica la pagina (Ctrl+F5).'));
    }
    const controller = new AbortController();
    const timeoutMs = AZIONI_LUNGHE_.indexOf(action) !== -1 ? TIMEOUT_LUNGO_MS_
      : (AZIONI_LETTURA_.indexOf(action) !== -1 ? TIMEOUT_LETTURA_MS_ : TIMEOUT_DEFAULT_MS_);
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    return fetch(CFG.API_URL, {
      method: 'POST',
      // Content-Type "text/plain" evita la preflight OPTIONS (non gestita da Apps Script).
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body),
      signal: controller.signal
    })
      .then(r => r.text().then(txt => ({ status: r.status, txt: txt })))
      .then(({ status, txt }) => {
        let res;
        try { res = JSON.parse(txt); }
        catch (e) {
          // v12.1: si distinguono le cause più comuni in base al contenuto della pagina ricevuta.
          const t = String(txt || '');
          if (/accesso negato|you need access|richiedi accesso|sign in|accedi/i.test(t)) {
            throw new Error('Il Web App non è pubblico: nel deployment imposta "Chi ha accesso" = Chiunque (Anyone) e crea una nuova versione.');
          }
          // v12.9: pattern specifici (prima bastava "limit"/"servizio"/"exceeded" ovunque nella pagina, e un
          // timeout di esecuzione veniva presentato come quota superata).
          if (/maximum execution time|tempo massimo di esecuzione/i.test(t)) {
            throw new Error('Lo script ha superato il tempo massimo di esecuzione di Apps Script: riprova; se persiste, i dati sono troppi per una sola richiesta.');
          }
          if (/invoked too many times|richiamato troppe volte|daily quota|quota giornaliera/i.test(t)) {
            throw new Error('Quota giornaliera di Google Apps Script superata (es. invio email): riprova più tardi.');
          }
          if (status === 404 || /Not Found|404/.test(t.slice(0, 500))) {
            throw new Error('URL del Web App non trovato (HTTP ' + status + '): controlla API_URL in config.js e che il deployment esista ancora.');
          }
          // Apps Script risponde con una pagina HTML (non JSON) in caso di quota superata,
          // timeout di esecuzione (6 min), deploy non aggiornato o permessi mancanti.
          throw new Error('Risposta non valida dal server (HTTP ' + status + '): errore nello script, timeout o deployment non aggiornato. Controlla Esecuzioni in Apps Script.');
        }
        if (!res.ok) throw new Error(res.error || 'Errore sconosciuto.');
        return res.data;
      })
      .catch(err => {
        if (err && err.name === 'AbortError') {
          throw new Error(
            'Il server non ha risposto entro ' + Math.round(timeoutMs / 1000) + ' secondi.' +
            (AZIONI_DI_SCRITTURA_.indexOf(action) !== -1
              ? ' ATTENZIONE: l\'operazione potrebbe essere stata comunque registrata. Controlla lo Storico Movimenti prima di ripetere.'
              : ' Riprova.')
          );
        }
        throw err;
      })
      .finally(() => clearTimeout(timer));
  }

  function leggiSessione_() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }
  function salvaSessione_(sess) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sess));
  }
  function cancellaSessione_() {
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem('mc_ultimi');
  }

  formLoginEmail.addEventListener('submit', function (e) {
    e.preventDefault();
    const email = document.getElementById('loginEmail').value.trim();
    if (!email) return;
    btnInviaOtp.disabled = true;
    btnInviaOtp.innerHTML = '<span class="login-spinner"></span> Invio in corso...';
    mostraStatoLogin_('');

    grezzoFetch_('richiediOtp', { email: email }, false)
      .then(res => {
        // v12.11: email in blocco o oltre il limite di richieste: il codice NON è partito, lo si dice (prima compariva
        // sempre "riceverai un codice"). Si resta sul passo dell'email.
        const stop = messaggioRichiestaOtp_(res);
        if (stop) { mostraStatoLogin_(stop, 'err'); return; }
        emailInAttesa = email;
        document.getElementById('loginEmailRiepilogo').textContent = email;
        loginStepEmail.classList.remove('active');
        loginStepOtp.classList.add('active');
        document.getElementById('loginOtp').focus();
        mostraStatoLogin_('Se l\'indirizzo è abilitato, riceverai un codice a breve.', 'ok');
      })
      .catch(err => mostraStatoLogin_(err.message, 'err'))
      .finally(() => {
        btnInviaOtp.disabled = false;
        btnInviaOtp.textContent = 'Invia Codice di Accesso';
      });
  });

  formLoginOtp.addEventListener('submit', function (e) {
    e.preventDefault();
    const otp = document.getElementById('loginOtp').value.trim();
    if (!otp) return;
    btnVerificaOtp.disabled = true;
    btnVerificaOtp.innerHTML = '<span class="login-spinner"></span> Verifica in corso...';
    mostraStatoLogin_('');

    grezzoFetch_('verificaOtp', { email: emailInAttesa, otp: otp }, false)
      .then(sess => {
        // Durata sessione lato client: solo indicativa (per decidere se saltare la
        // schermata di login ad un successivo avvio); la vera scadenza è sempre
        // applicata dal backend (validaSessione_ in Auth.js) ad ogni chiamata.
        salvaSessione_({
          token: sess.token,
          email: sess.email,
          nome: sess.nome,
          role: sess.role,
          creato: Date.now()
        });
        window.avvioPronto_ = sess.avvio || null;
        entraNellApp_(sess);
      })
      .catch(err => mostraStatoLogin_(err.message, 'err'))
      .finally(() => {
        btnVerificaOtp.disabled = false;
        btnVerificaOtp.textContent = 'Conferma e Accedi';
      });
  });

  btnCambiaEmail.addEventListener('click', function () {
    loginStepOtp.classList.remove('active');
    loginStepEmail.classList.add('active');
    mostraStatoLogin_('');
    document.getElementById('loginOtp').value = '';
  });

  btnRinviaOtp.addEventListener('click', function () {
    if (!emailInAttesa) return;
    mostraStatoLogin_('Invio di un nuovo codice...', 'ok');
    grezzoFetch_('richiediOtp', { email: emailInAttesa }, false)
      .then(res => {
        const stop = messaggioRichiestaOtp_(res);
        if (stop) mostraStatoLogin_(stop, 'err');
        else mostraStatoLogin_('Se l\'indirizzo è abilitato, riceverai un nuovo codice a breve.', 'ok');
      })
      .catch(err => mostraStatoLogin_(err.message, 'err'));
  });

  btnLogout.addEventListener('click', function () {
    const sess = leggiSessione_();
    cancellaSessione_();
    if (sess && sess.token) {
      // v10: prima il reload partiva SUBITO dopo la fetch e il browser poteva annullare la
      // richiesta prima che il server revocasse la sessione. Si attende la risposta (max 4 s,
      // per non bloccare il logout se il server non risponde) e poi si ricarica.
      Promise.race([
        grezzoFetch_('logout', { token: sess.token }, false).catch(() => {}),
        new Promise(resolve => setTimeout(resolve, 4000))
      ]).then(() => window.location.reload());
    } else {
      window.location.reload();
    }
  });

  function entraNellApp_(sess) {
    document.body.dataset.role = sess.role;
    document.getElementById('userBadgeEmail').textContent = sess.email;
    document.getElementById('userBadgeRuolo').textContent = sess.role;
    const nomeEl = document.getElementById('userBadgeNome');
    if (sess.nome) { nomeEl.textContent = sess.nome; nomeEl.style.display = 'block'; }

    loginScreen.style.display = 'none';
    document.getElementById('homePubblica').hidden = true;
    appEl.classList.add('visible');
    if (topbarEl) topbarEl.classList.add('visible');

    avviaApp_();
    aggiornaVoceHome_();
    // Ricaricando la pagina si resta dove si era; altrimenti si parte dalla Dashboard.
    const scheda = schedaPermessa_(location.hash.slice(1));
    if (scheda && !scheda.classList.contains('active')) { vistaDaStoria_ = true; scheda.click(); vistaDaStoria_ = false; }
    segnaVista_(scheda ? scheda.dataset.tab : 'dashboard', true);
  }

  // ---------------------------------------------------------------------
  // 2) callApi() + shim di google.script.run
  // ---------------------------------------------------------------------

  let sessioneScadutaGestita_ = false;
  function callApi(action, params) {
    return grezzoFetch_(action, params, true).catch(err => {
      // Se il backend rifiuta la sessione (scaduta o revocata), forziamo un nuovo
      // login pulito invece di lasciare l'utente bloccato su una schermata rotta.
      const msg = String(err.message || '');
      // v11: solo i veri errori di sessione (prima anche "Richiesta non autorizzata", cioè App-Key errata, mostrava "Sessione scaduta").
      if (msg.indexOf('Sessione') === 0 || msg === 'Accesso non autorizzato.') {
        // v10: con più chiamate in parallelo (o con l'handler di errore di init) l'alert
        // compariva più volte. Si gestisce UNA sola volta e la promise resta pendente, così
        // i failure handler dei chiamanti non mostrano un secondo messaggio: la pagina si ricarica.
        if (!sessioneScadutaGestita_) {
          sessioneScadutaGestita_ = true;
          cancellaSessione_();
          alert('Sessione scaduta o non valida. Effettua nuovamente il login.');
          window.location.reload();
        }
        return new Promise(function () {});
      }
      throw err;
    });
  }

  const MAPPA_AZIONI_ = {
    getInizializzazione: () => callApi('init'),
    getGiacenze: () => callApi('getGiacenze'),
    getProdotti: () => callApi('getProdotti'),
    getAlerts: () => callApi('getAlerts'),
    getDashboard: () => callApi('getDashboard'),
    eseguiCarico: (a) => callApi('eseguiCarico', { dati: a[0] }),
    eseguiScarico: (a) => callApi('eseguiScarico', { dati: a[0] }),
    salvaModificaArticolo: (a) => callApi('salvaModificaArticolo', { codice: a[0], descrizione: a[1], tipo: a[2], scortaMinima: a[3], note: a[4], rettifica: a[5] }),
    eliminaArticoloCompleto: (a) => callApi('eliminaArticoloCompleto', { codice: a[0] }),
    getStoricoMovimenti: (a) => callApi('getStoricoMovimenti', { query: a[0], filtroOperazione: a[1], offset: a[2], limit: a[3], ordine: a[4], ancora: a[5], dal: a[6], al: a[7] }),
    esportaGiacenzeCSV: () => callApi('esportaGiacenzeCSV'),
    esportaStoricoCSV: (a) => callApi('esportaStoricoCSV', { filtroCodice: a[0], dal: a[1], al: a[2] }),
    salvaGiorniAvviso: (a) => callApi('salvaGiorniAvviso', { giorni: a[0] }),
    salvaGiorniPriorita: (a) => callApi('salvaGiorniPriorita', { giorni: a[0] }),
    salvaImpostazioniScadenza: (a) => callApi('salvaImpostazioniScadenza', a[0]),
    inviaNotificaScadenze: () => callApi('inviaNotificaScadenze'),
    backupManuale: () => callApi('backupManuale'),
    elencoBackup: () => callApi('elencoBackup'),
    ripristinaBackup: (a) => callApi('ripristinaBackup', { fileId: a[0] })
  };

  function creaGoogleScriptRunShim_() {
    let successHandler = null;
    let failureHandler = null;
    const proxy = {
      withSuccessHandler(cb) { successHandler = cb; return proxy; },
      withFailureHandler(cb) { failureHandler = cb; return proxy; }
    };
    Object.keys(MAPPA_AZIONI_).forEach(nome => {
      proxy[nome] = function (...args) {
        // FIX CRITICO: gli handler vanno CATTURATI in costanti locali al momento della
        // chiamata. Prima venivano azzerati subito dopo l'avvio della richiesta, mentre i
        // .then()/.catch() li leggevano più tardi (in modo asincrono): a quel punto erano
        // già null, quindi né il success né il failure handler venivano mai eseguiti e la
        // UI restava per sempre in "Caricamento..." / "Registrazione in corso...".
        const onOk = successHandler;
        const onErr = failureHandler;
        successHandler = null;
        failureHandler = null;

        MAPPA_AZIONI_[nome](args).then(
          risultato => {
            if (!onOk) return;
            try { onOk(risultato); }
            catch (e) { console.error('Errore nel success handler di ' + nome + ':', e); }
          },
          err => {
            if (onErr) {
              try { onErr(err); }
              catch (e) { console.error('Errore nel failure handler di ' + nome + ':', e); }
            } else {
              console.error(err);
            }
          }
        );
      };
    });
    return proxy;
  }

  window.google = window.google || {};
  window.google.script = window.google.script || {};
  Object.defineProperty(window.google.script, 'run', {
    get() { return creaGoogleScriptRunShim_(); }
  });

  // ---------------------------------------------------------------------
  // 3) LOGICA APPLICATIVA ORIGINALE (invariata, ex JavaScript.html)
  //    Eseguita solo dopo un login riuscito, tramite avviaApp_().
  // ---------------------------------------------------------------------

  window.avviaApp_ = function avviaApp_() {
const USER_ROLE = document.body.dataset.role || '';
const IS_ADMIN = USER_ROLE === 'Admin';

let localGiacenze = [];
let localAlerts = null;
let localEsauriti = [];   // v12.10: articoli in anagrafica senza giacenza (quantità 0): visibili come "Esaurito"
let storicoDatiCorrenti = [];
let giacenzeSortDir = null;
let storicoSortDir = 'desc';

// PAGINAZIONE STORICO: invece di caricare l'intero registro movimenti in un colpo solo,
// si richiedono al backend blocchi di STORICO_PAGE_SIZE righe per volta (le più recenti
// per prime), e si espone un pulsante "Carica altre" per richiedere il blocco successivo.
// La ricerca (per Codice o Descrizione) e il filtro Tipo Operazione sono entrambi
// applicati lato server (vedi getStoricoMovimenti in Magazzino.js), così totale/haAltri
// riflettono sempre esattamente ciò che è filtrato, non solo la ricerca per codice.
const STORICO_PAGE_SIZE = 100;
let storicoOffset = 0;
let storicoQueryCorrente = '';
let storicoOperazioneCorrente = 'DEFAULT';
let storicoHaAltri = false;
let storicoAncora = null;             // v12.4: ultima riga del foglio vista alla prima pagina (evita righe doppie con scritture concorrenti)
let storicoTotaleRighe = 0;
let storicoCaricamentoInCorso = false;
let storicoRichiestaId = 0;          // v10: scarta le risposte di richieste superate da una più recente
let storicoDal = '', storicoAl = '';
let storicoOrdineCorrente = 'desc';  // v10: ordine (asc/desc) applicato dal server

function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// BUGFIX FUSO ORARIO: le date di scadenza arrivano dal backend come stringa "sola data"
// (yyyy-MM-dd, es. "2025-06-15"). Per specifica ECMAScript, new Date("2025-06-15") viene
// interpretata come MEZZANOTTE UTC, non mezzanotte locale — a differenza di new Date(y,
// m, d) che usa sempre il fuso orario del browser. Per un utente con fuso orario indietro
// rispetto a UTC (es. Americhe), la conversione a data locale può "scivolare" al giorno
// precedente: la data mostrata risulta sbagliata di un giorno e, cosa più grave, la riga
// in tabella "Giacenze Correnti" può essere classificata erroneamente come "In Scadenza"
// invece che "Scaduto" (o viceversa). Si costruisce qui la data dai componenti anno/mese/
// giorno espliciti (sempre interpretati in locale), esattamente come già fa
// parseDataInput_() lato backend (Magazzino.js), invece di affidarsi al parsing
// ambiguo di new Date() su una stringa di sola data.
function parseDataSolaData(stringaData) {
  if (!stringaData) return null;
  const parti = String(stringaData).split('-');
  if (parti.length === 3) {
    const y = parseInt(parti[0], 10);
    const m = parseInt(parti[1], 10) - 1;
    const g = parseInt(parti[2], 10);
    const dt = new Date(y, m, g, 0, 0, 0, 0);
    return isNaN(dt.getTime()) ? null : dt;
  }
  const dt = new Date(stringaData);
  return isNaN(dt.getTime()) ? null : dt;
}

// v12.11: "oggi" per colorare le righe. Prima si usava la data del browser: per chi apre l'app da un fuso diverso da quello
// dello script (Europe/Rome) i colori potevano differire di un giorno dai contatori della Dashboard (calcolati dal server).
// Si usa il giorno inviato dal backend (alerts.oggi); se manca (backend vecchio) si calcola in Europe/Rome.
function giornoOggi_() {
  if (localAlerts && localAlerts.oggi) return localAlerts.oggi;
  return giornoItalia_();
}
/** Il giorno di adesso in Italia, anche se la pagina è aperta da ieri. */
function giornoItalia_() {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  } catch (e) {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
}

function formattaDataItaliana(stringaData) {
  if (!stringaData || stringaData === 'Nessuna' || stringaData === '-') return '<span style="color:var(--text-muted);">Nessuna</span>';
  const d = parseDataSolaData(stringaData);
  if (!d) return escapeHtml(stringaData);
  return d.toLocaleDateString('it-IT');
}

// v10: il backend invia le date/ore come "yyyy-MM-dd HH:mm:ss" (con lo SPAZIO). Non è un
// formato ISO valido: alcune versioni di Safari/iOS restituiscono Invalid Date. Si costruisce
// la data dai componenti (ora locale), come già fatto per le date di sola scadenza.
function parseDataOra(stringa) {
  if (!stringa) return null;
  const m = String(stringa).match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (m) {
    const dt = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
    return isNaN(dt.getTime()) ? null : dt;
  }
  const dt = new Date(stringa);
  return isNaN(dt.getTime()) ? null : dt;
}

function formattaDataOraItaliana(stringaDataOra) {
  if (!stringaDataOra) return '';
  const d = parseDataOra(stringaDataOra);
  if (!d) return escapeHtml(stringaDataOra);
  return d.toLocaleString('it-IT');
}

function aggiornaIndicatoreOrdinamento(thId, direzione) {
  const th = document.getElementById(thId);
  if (!th) return;
  const icona = th.querySelector('.sort-icon');
  if (icona) icona.textContent = direzione === 'asc' ? '▲' : direzione === 'desc' ? '▼' : '';
}

// ADATTABILITÀ SMARTPHONE/TABLET: la sidebar diventa un pannello a comparsa sotto la
// soglia definita in Stylesheet.html (.sidebar.open). Hamburger nella topbar, overlay
// di sfondo e pulsante di chiusura nella sidebar controllano tutti lo stesso stato.
const sidebarEl_ = document.querySelector('.sidebar');
const sidebarOverlayEl_ = document.getElementById('sidebarOverlay');
const menuToggleBtn_ = document.getElementById('menuToggleBtn');
const sidebarCloseBtn_ = document.getElementById('sidebarCloseBtn');

function apriSidebarMobile_() {
  if (sidebarEl_) sidebarEl_.classList.add('open');
  if (sidebarOverlayEl_) sidebarOverlayEl_.classList.add('active');
}
function chiudiSidebarMobile_() {
  if (sidebarEl_) sidebarEl_.classList.remove('open');
  if (sidebarOverlayEl_) sidebarOverlayEl_.classList.remove('active');
}
if (menuToggleBtn_) {
  menuToggleBtn_.addEventListener('click', function() {
    if (sidebarEl_ && sidebarEl_.classList.contains('open')) chiudiSidebarMobile_();
    else apriSidebarMobile_();
  });
}
if (sidebarCloseBtn_) sidebarCloseBtn_.addEventListener('click', chiudiSidebarMobile_);
if (sidebarOverlayEl_) sidebarOverlayEl_.addEventListener('click', chiudiSidebarMobile_);

document.querySelectorAll('.nav-btn').forEach(btn => {
  btn.addEventListener('click', function() {
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
    this.classList.add('active');
    document.getElementById('tab-' + this.dataset.tab).classList.add('active');
    segnaVista_(this.dataset.tab);
    
    // BUGFIX v12.8: mancava il controllo IS_ADMIN (a differenza di ogni altro punto del file
    // che gestisce funzionalità riservate agli Admin, vedi es. renderizzaTabellaGiacenze). Il
    // tab "Export & Cloud" è visibile a TUTTI (contiene l'export CSV, usabile anche dagli
    // Operatori), ma la sezione backup al suo interno è .admin-only (nascosta via CSS). Senza
    // questo controllo, ogni Operatore che apriva il tab generava comunque una chiamata di rete
    // a elencoBackup(), rifiutata dal backend con "Solo un utente Amministratore può compiere
    // questa operazione." (nessuna falla di sicurezza, ma una chiamata sprecata e un errore in
    // console ad ogni apertura del tab).
    if (this.dataset.tab === 'esporta' && IS_ADMIN && document.getElementById('tabellaBackup')) {
      aggiornaListaBackup();
      caricaImpostazioniBackup_();
      caricaRipristini_();
    }
    if (this.dataset.tab === 'storico') {
      // BUGFIX: qui veniva sempre passata una stringa vuota, azzerando in silenzio
      // qualunque ricerca già digitata dall'utente (il campo testo restava però invariato
      // a video, mostrando ancora il vecchio valore): bastava riaprire il tab Storico, o
      // anche solo cliccarlo di nuovo, perché la ricerca "sparisse" senza che nulla lo
      // segnalasse, dando l'impressione che le ricerche "non funzionassero bene". Si
      // ricarica invece con il valore attualmente presente nel campo di ricerca, così
      // risultati mostrati e testo del campo restano sempre coerenti fra loro.
      const queryAttuale = document.getElementById('storicoFiltroRicerca') ? document.getElementById('storicoFiltroRicerca').value : '';
      eseguiCaricaStorico(queryAttuale);
    }
    if (this.dataset.tab === 'dashboard' || this.dataset.tab === 'giacenze') {
      // BUGFIX: la Dashboard veniva popolata una sola volta all'avvio (init()) e mai più
      // ricaricata dal server nel corso della sessione, a differenza dei tab "Storico" ed
      // "Esporta" che già si aggiornano al click. Chi restava collegato a lungo, operando
      // su altri tab (anche da un altro dispositivo/utente), tornando su Dashboard vedeva
      // quindi giacenze e avvisi non più aggiornati. Si ricarica ora da capo ogni volta.
      ricaricaDashboardDalServer_();
    }

    // Su smartphone/tablet il menu si chiude automaticamente dopo la selezione,
    // per lasciare subito spazio al contenuto della tab scelta.
    chiudiSidebarMobile_();
  });
});

// v12.9: versione MINIMA del backend compatibile con questo frontend. Prima si confrontava solo 'v12': un backend
// v12.0-12.4 (senza idempotenza di Carico/Scarico, limiti di lunghezza, ecc.) non veniva segnalato.
const BACKEND_MINIMO_ = [12, 12]; // v12.11: quantità rigorosa, avviso Scorta Minima ignorata, blocco OTP comunicato, alerts.oggi (v12.10: prodottiEsauriti)
const BACKEND_MINIMO_TESTO_ = 'v12.12';
function backendAggiornato_(versione) {
  const m = /^v(\d+)(?:\.(\d+))?/.exec(String(versione || ''));
  if (!m) return false;
  const maj = Number(m[1]), min = Number(m[2] || 0);
  return maj > BACKEND_MINIMO_[0] || (maj === BACKEND_MINIMO_[0] && min >= BACKEND_MINIMO_[1]);
}

const CHIAVE_ULTIMI_ = 'mc_ultimi';
function ricordaUltimi_(d) {
  try {
    localStorage.setItem(CHIAVE_ULTIMI_, JSON.stringify({ email: document.getElementById('userBadgeEmail').textContent, giacenze: d.giacenze, alerts: d.alerts, prodottiEsauriti: d.prodottiEsauriti || [] }));
  } catch (e) { try { localStorage.removeItem(CHIAVE_ULTIMI_); } catch (e2) {} }
}
/** Alla riapertura mostra subito gli ultimi dati visti, dichiarandoli tali, mentre arrivano quelli aggiornati. */
function mostraUltimi_() {
  let d = null;
  try { d = JSON.parse(localStorage.getItem(CHIAVE_ULTIMI_)); } catch (e) {}
  if (!d || !Array.isArray(d.giacenze) || !d.alerts || d.email !== document.getElementById('userBadgeEmail').textContent) return;
  try {
    localGiacenze = d.giacenze; localAlerts = d.alerts; localEsauriti = d.prodottiEsauriti || [];
    renderizzaDashboard(d.alerts); applicaFiltroGiacenzeCorrente_(); popolaTendinaScarico(d.giacenze);
    const box = document.getElementById('datiNonAggiornati');
    if (box) { box.textContent = '⏱️ Ultimi dati visti: aggiornamento in corso...'; box.style.display = 'block'; }
  } catch (e) { localStorage.removeItem(CHIAVE_ULTIMI_); }
}

function init() {
  const mostra = data => {
    // v11: il ruolo effettivo lo decide il server (foglio Utenti). Se è cambiato dopo il login
    // (es. Admin retrocesso a Operatore) si aggiorna la sessione salvata e si ricarica la pagina,
    // così pulsanti e voci di menu corrispondono ai permessi reali.
    if (data.userRole && data.userRole !== USER_ROLE) {
      const sessSalvata = leggiSessione_();
      if (sessSalvata) { sessSalvata.role = data.userRole; salvaSessione_(sessSalvata); }
      window.location.reload();
      return;
    }
    // v12.2: verifica che il backend pubblicato sia della stessa versione del frontend.
    const vInfo = document.getElementById('versioneInfo');
    if (vInfo) {
      if (!backendAggiornato_(data.backendVersion)) {
        vInfo.textContent = '⚠ Backend non aggiornato (' + (data.backendVersion || 'versione precedente') + ', richiesto ' + BACKEND_MINIMO_TESTO_ + '): crea un nuovo deployment in Apps Script.';
        vInfo.style.display = 'block';
      } else vInfo.style.display = 'none';
    }
    localGiacenze = data.giacenze;
    localAlerts = data.alerts;
    localEsauriti = data.prodottiEsauriti || [];
    renderizzaDashboard(data.alerts);
    applicaFiltroGiacenzeCorrente_();
    aggiornaIndicatoreOrdinamento('thGiacenzeScadenza', giacenzeSortDir);
    aggiornaIndicatoreOrdinamento('thStoricoData', storicoSortDir);
    
    popolaTendinaScarico(data.giacenze);

    const inputGiorni = document.querySelector('#formImpostazioni [name=giorniAvviso]');
    if (inputGiorni) inputGiorni.value = data.config.GiorniAvvisoScadenza || 30;
    const inputGiorniPriorita = document.querySelector('#formImpostazioni [name=giorniPriorita]');
    if (inputGiorniPriorita) inputGiorniPriorita.value = data.config.GiorniPrioritaScadenza || 7;
    
    const inputNotifiche = document.querySelector('#formImpostazioni [name=notificheAttive]');
    if (inputNotifiche) inputNotifiche.checked = data.config.NotificheAttive === '1';
    const inputOra = document.querySelector('#formImpostazioni [name=oraNotifica]');
    if (inputOra) inputOra.value = data.config.OraNotifica;
    const inputDest = document.getElementById('campoDestinatari');
    if (inputDest && data.config.DestinatariEmail !== undefined) inputDest.value = data.config.DestinatariEmail;
    const linkSheet = document.getElementById('linkSheet');
    if (linkSheet && data.spreadsheetUrl) linkSheet.href = data.spreadsheetUrl;
    mostraDatiNonAggiornati_('');
    ricordaUltimi_(data);
  };
  // I dati arrivati insieme al login evitano una seconda attesa.
  if (window.avvioPronto_) { const pronti = window.avvioPronto_; window.avvioPronto_ = null; mostra(pronti); return; }
  if (localGiacenze.length === 0) mostraUltimi_();
  google.script.run.withSuccessHandler(mostra)
  // BUGFIX: init() non aveva un withFailureHandler. Gli errori di sessione scaduta sono
  // già gestiti a monte da callApi(), ma qualsiasi ALTRO errore (rete assente, foglio
  // irraggiungibile, quota superata, ecc.) passava sotto silenzio: la Dashboard restava
  // vuota indefinitamente, senza alcun messaggio che spiegasse il motivo all'utente.
  .withFailureHandler(err => {
    // v12: invece di un semplice alert senza uscita, si offre di riprovare subito.
    if (confirm('Errore nel caricamento dei dati: ' + err.message + '\n\nVuoi riprovare ora?')) init();
  })
  .getInizializzazione();
}

function popolaTendinaScarico(giacenze) {
  const select = document.getElementById('selectScaricoRapido');
  if (!select) return;
  
  select.innerHTML = '<option value="">-- Seleziona un articolo lotto per autocompilare o scrivi sotto --</option>';
  
  const disponibili = giacenze.filter(g => (Number(g.quantita) || 0) > 0);
  disponibili.forEach(g => {
    const opt = document.createElement('option');
    opt.value = g.codice;
    opt.dataset.lotto = g.lotto || '';
    opt.dataset.scadenza = g.scadenza || ''; // v12.9: identifica la RIGA precisa (lotto + scadenza)
    
    let d = parseDataSolaData(g.scadenza);
    let scadenzaTesto = d ? d.toLocaleDateString('it-IT') : 'Nessuna';
    const scaduto = g.scadenza && g.scadenza < giornoOggi_();
    opt.textContent = `${scaduto ? '⛔ SCADUTO - ' : ''}${g.codice} - ${g.descrizione} [Lotto: ${g.lotto || 'N.D.'} | Scad: ${scadenzaTesto}] (Disp: ${g.quantita})`;
    select.appendChild(opt);
  });
}

// CATEGORIE per cui il Numero di Lotto è FACOLTATIVO al Carico (deve restare allineata
// alla costante CATEGORIE_LOTTO_FACOLTATIVO_ in Magazzino.js sul backend). Questa lista
// governa solo l'esperienza utente lato client (asterisco, attributo "required" e
// messaggio informativo sul campo): la validazione che conta davvero, e che non può
// essere aggirata, resta comunque quella lato server in eseguiCarico().
const CATEGORIE_LOTTO_FACOLTATIVO_ = ['Alimentari'];

const caricoTipoSelect_ = document.getElementById('caricoTipo');
const caricoLottoInput_ = document.getElementById('caricoLotto');
const caricoLottoObbligoSpan_ = document.getElementById('caricoLottoObbligo');
const caricoLottoHintSpan_ = document.getElementById('caricoLottoFacoltativoHint');

// Aggiorna l'attributo "required" del campo Lotto e l'indicazione visiva (asterisco
// rosso vs messaggio "Facoltativo per questa categoria") in base alla Categoria/Tipo
// attualmente selezionata nel form di Carico. Va richiamata ogni volta che il valore del
// select "Categoria / Tipo" può essere cambiato: al cambio manuale dell'utente, dopo la
// precompilazione da "Giacenze Correnti" (vaiACaricoConDati) e dopo ogni reset del form
// (il reset riporta il select alla prima opzione, ma NON tocca da solo l'attributo
// "required" impostato qui via JS, che altrimenti resterebbe disallineato).
function aggiornaObbligoLottoCarico_() {
  if (!caricoTipoSelect_ || !caricoLottoInput_) return;
  const facoltativo = CATEGORIE_LOTTO_FACOLTATIVO_.indexOf(caricoTipoSelect_.value) !== -1;
  caricoLottoInput_.required = !facoltativo;
  if (caricoLottoObbligoSpan_) caricoLottoObbligoSpan_.style.display = facoltativo ? 'none' : 'inline';
  if (caricoLottoHintSpan_) caricoLottoHintSpan_.style.display = facoltativo ? 'inline' : 'none';
}

if (caricoTipoSelect_) {
  caricoTipoSelect_.addEventListener('change', aggiornaObbligoLottoCarico_);
  aggiornaObbligoLottoCarico_(); // stato iniziale coerente col valore di default del select
}

// NAVIGAZIONE RAPIDA DASHBOARD -> CARICO/SCARICO, con precompilazione dei campi.
// Visibile e utilizzabile da TUTTI gli utenti (non solo Admin).
// BUGFIX: la Soglia Scorta Minima dell'articolo (già nota da Giacenze Correnti, vedi
// tr.dataset.scortaMinima in renderizzaTabellaGiacenze) non veniva precompilata insieme
// agli altri campi. Il form di Carico invia la soglia solo se il campo NON è vuoto (vedi
// eseguiCarico in Magazzino.js), quindi lasciarlo vuoto di per sé non la azzera già oggi;
// tuttavia mostrare il valore attuale evita che l'utente lo veda come "non impostato" e
// digiti una nuova soglia diversa da quella reale, sovrascrivendola per errore durante un
// semplice carico merci.
function vaiACaricoConDati(codice, descrizione, tipo, lotto, scadenza, scortaMinima) {
  const navBtn = document.querySelector('.nav-btn[data-tab="carico"]');
  if (navBtn) navBtn.click();

  const inCodice = document.getElementById('caricoCodice');
  const inDescrizione = document.getElementById('caricoDescrizione');
  const inTipo = document.getElementById('caricoTipo');
  const inLotto = document.getElementById('caricoLotto');
  const inScadenza = document.getElementById('caricoScadenza');
  const inQuantita = document.getElementById('caricoQuantita');
  const inScortaMinima = document.getElementById('caricoScortaMinima');

  if (inCodice) inCodice.value = codice || '';
  if (inDescrizione) inDescrizione.value = descrizione || '';
  if (inTipo && tipo) inTipo.value = tipo;
  if (inLotto) inLotto.value = lotto || '';
  if (inScadenza) inScadenza.value = scadenza || '';
  if (inScortaMinima) inScortaMinima.value = (scortaMinima !== undefined && scortaMinima !== null && String(scortaMinima).trim() !== '') ? Number(scortaMinima) : '';
  if (inQuantita) { inQuantita.value = ''; inQuantita.focus(); }
  // Il Tipo precompilato può cambiare se il Lotto è obbligatorio o facoltativo per
  // questo articolo (es. un articolo già censito come "Alimentari"): riallinea subito
  // l'attributo "required"/l'indicazione visiva sul campo Lotto.
  aggiornaObbligoLottoCarico_();
}

// v12.9: scadenza della riga scelta (da tendina o da tabella). Se presente viene inviata al backend, che scarica
// SOLO da quella riga (prima: FEFO su tutte le righe dello stesso lotto, o dell'intero articolo con lotto vuoto).
// Si azzera appena l'utente modifica a mano Codice o Lotto, o resetta il form.
let scaricoScadenzaScelta_ = '';

function vaiAScaricoConDati(codice, lotto, scadenza) {
  const navBtn = document.querySelector('.nav-btn[data-tab="scarico"]');
  if (navBtn) navBtn.click();

  const inCodice = document.getElementById('inputScaricoCodice');
  const inLotto = document.getElementById('inputScaricoLotto');
  const inQuantita = document.getElementById('scaricoQuantita');

  if (inCodice) inCodice.value = codice || '';
  if (inLotto) inLotto.value = lotto || '';
  scaricoScadenzaScelta_ = scadenza || '';
  if (inQuantita) { inQuantita.value = ''; inQuantita.focus(); }
}

const selectScarico = document.getElementById('selectScaricoRapido');
if (selectScarico) {
  selectScarico.addEventListener('change', function() {
    const inputCodice = document.getElementById('inputScaricoCodice');
    const inputLotto = document.getElementById('inputScaricoLotto');
    
    if (this.value) {
      inputCodice.value = this.value;
      const selectedOption = this.options[this.selectedIndex];
      inputLotto.value = selectedOption.dataset.lotto || '';
      scaricoScadenzaScelta_ = selectedOption.dataset.scadenza || '';
    } else {
      inputCodice.value = '';
      inputLotto.value = '';
      scaricoScadenzaScelta_ = '';
    }
  });
}
['inputScaricoCodice', 'inputScaricoLotto'].forEach(function (id) {
  const el = document.getElementById(id);
  if (el) el.addEventListener('input', function () { scaricoScadenzaScelta_ = ''; });
});

// LOGICA DEI WIDGET IN RIGA UNICA
function renderizzaDashboard(alerts) {
  const panel = document.getElementById('alertsPanel');
  if (!panel) return;
  panel.innerHTML = '';

  if (!alerts) return;

  const giorniConfig = alerts.giorniAvviso ? alerts.giorniAvviso : 30; // v12.5: dal parametro, non da una variabile esterna

  const cardsData = [
    { titolo: 'Scaduti', valore: alerts.scaduti.length, classe: 'danger', descr: 'Lotti oltre data limite' },
    { titolo: 'In scadenza', valore: alerts.inScadenza.length, classe: 'warning', descr: `Prossimi ${giorniConfig} gg` },
    { titolo: 'Sotto scorta', valore: alerts.sottoScorta.length, classe: 'info', descr: 'Articoli sotto soglia' }
  ];

  // BUGFIX ADATTABILITÀ MOBILE: il contenitore (#alertsPanel) usava in precedenza uno
  // stile inline "display:flex; flex-wrap:nowrap", che impediva ai 3 widget di andare a
  // capo. Con ogni widget vincolato a un min-width di 150px, su smartphone (viewport
  // < ~480px) i widget non riuscivano a restringersi abbastanza: la riga risultava più
  // larga dello schermo e traboccava orizzontalmente, tagliando il contenuto invece di
  // impilarsi su più righe. Il contenitore ora usa la classe .alerts-grid già definita
  // in style.css (grid con auto-fit/minmax), che va automaticamente a capo su schermi
  // stretti; qui basta lasciare che i widget occupino la propria cella di griglia senza
  // stili inline in conflitto.
  if (!IS_ADMIN) cardsData.shift(); // l'Operatore non vede i lotti scaduti
  cardsData.forEach(c => {
    const card = document.createElement('div');
    card.className = `widget-alert ${c.classe}${c.valore ? '' : ' zero'}`;
    card.innerHTML = `<div class="num">${c.valore}</div><div class="label">${escapeHtml(c.titolo)}</div><div class="label descr">${escapeHtml(c.descr)}</div>`;
    panel.appendChild(card);
  });
  renderizzaSottoScorta(alerts.sottoScorta);
  renderizzaScadenzePrioritarie(alerts);
}

// Pannello "Prodotti in Scadenza — Priorità di Utilizzo": elenca, in ordine di urgenza
// (dal più urgente al meno urgente, stesso ordinamento FEFO già calcolato dal backend in
// getAlerts), prima i lotti scaduti e poi quelli entro la soglia di priorità, segnando
// entrambi in rosso perché richiedono un'azione (smaltimento o utilizzo immediato).
// I lotti "in scadenza" ma oltre la soglia di priorità non compaiono qui (restano
// comunque visibili, in arancione, nella tabella Giacenze sottostante).
function giorniTesto_(n) { n = Math.abs(Number(n) || 0); return n + (n === 1 ? ' giorno' : ' giorni'); } // v12.5: "1 giorno" invece di "1 giorni"

function renderizzaScadenzePrioritarie(alerts) {
  const box = document.getElementById('scadenzePrioritarieBox');
  const container = document.getElementById('scadenzePrioritarieDettaglio');
  if (!box || !container) return;

  const scaduti = (alerts && alerts.scaduti) || [];
  const prioritari = ((alerts && alerts.inScadenza) || []).filter(g => g.prioritario);

  if (scaduti.length === 0 && prioritari.length === 0) {
    box.style.display = 'none';
    container.innerHTML = '';
    return;
  }
  box.style.display = 'block';
  box.querySelector('h3').textContent = IS_ADMIN ? 'Da usare per primi e scaduti' : 'Da usare per primi';
  container.innerHTML = '';

  function rigaBox_(g, etichetta, testoGiorni) {
    const div = document.createElement('div');
    div.className = 'riga-priorita' + (etichetta.indexOf('SCADUTO') !== -1 ? ' scaduto' : '');
    div.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center; width:100%; gap:12px; flex-wrap:wrap;">
        <strong style="color:var(--text-main); font-size:13px;">${escapeHtml(g.codice)} — ${escapeHtml(g.descrizione)}</strong>
        <span class="badge priorita" style="font-size:11px; padding:3px 8px;">${escapeHtml(etichetta)}</span>
      </div>
      <div style="margin-top:6px; font-size:12px; color:var(--red); display:flex; flex-wrap:wrap; gap:8px;">
        <span>• Lotto: ${escapeHtml(g.lotto || 'N.D.')} — Disponibile: ${g.quantita} pz — ${escapeHtml(testoGiorni)}</span>
      </div>
    `;
    container.appendChild(div);
  }

  scaduti.forEach(g => {
    rigaBox_(g, 'SCADUTO', `Scaduto da ${giorniTesto_(g.giorniMancanti)}`);
  });
  prioritari.forEach(g => {
    const testo = g.giorniMancanti === 0 ? 'Scade OGGI' : `Scade tra ${giorniTesto_(g.giorniMancanti)}`;
    rigaBox_(g, 'USARE PRIMA', testo);
  });
}

function renderizzaSottoScorta(lista) {
  const container = document.getElementById('sottoScortaDettaglio');
  if (!container) return;
  container.innerHTML = '';

  if (lista.length === 0) {
    container.innerHTML = '<p style="color:var(--text-muted); font-size:14px; margin:0;">🟢 Ottimo! Nessun articolo attualmente sotto la scorta minima impostata.</p>';
    return;
  }

  lista.forEach(item => {
    const box = document.createElement('div');
    box.style.background = 'var(--bg-soft)';
    box.style.border = '1px solid var(--border)';
    box.style.borderRadius = '6px';
    box.style.padding = '10px 14px';

    let htmlLotti = '';
    if (item.lotti && item.lotti.length > 0) {
      htmlLotti = `<div style="margin-top:6px; font-size:12px; color:var(--cyan); display:flex; flex-wrap:wrap; gap:8px;">` +
        item.lotti.map(l => {
          let d = parseDataSolaData(l.scadenza);
          let scadenzaFmt = d ? d.toLocaleDateString('it-IT') : '';
          return `<span>• Lotto: ${escapeHtml(l.lotto)} — Disponibile: ${l.quantita} pz ${scadenzaFmt ? '['+scadenzaFmt+']' : ''}</span>`;
        }).join('') +
        `</div>`;
    } else {
      htmlLotti = `<div style="margin-top:6px; font-size:12px; color:var(--red);">⚠️ Nessun lotto utilizzabile (non scaduto) a magazzino (Totale: 0 unità)</div>`;
    }

    box.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center; width:100%; gap:12px;">
        <strong style="color:var(--text-main); font-size:13px;">${escapeHtml(item.codice)} — ${escapeHtml(item.descrizione)}</strong>
        <span class="badge" style="background:var(--red-soft); color:var(--red); font-weight:600; font-size:12px; padding:2px 8px; border-radius:4px; white-space:nowrap;">
          Disponibile: ${item.quantitaAttuale} / Minimo richiesto: ${item.scortaMinima}
        </span>
      </div>
      ${htmlLotti}
    `;
    container.appendChild(box);
  });
}

function applicaOrdinamentoGiacenze(elenco) {
  if (!giacenzeSortDir) return elenco;
  return [...elenco].sort((a, b) => {
    if (!a.scadenza && !b.scadenza) return 0;
    if (!a.scadenza) return 1;
    if (!b.scadenza) return -1;
    return giacenzeSortDir === 'asc' ? new Date(a.scadenza) - new Date(b.scadenza) : new Date(b.scadenza) - new Date(a.scadenza);
  });
}

function renderizzaTabellaGiacenze(elenco, alerts) {
  const tbody = document.querySelector('#tabellaGiacenze tbody');
  if (!tbody) return;
  tbody.innerHTML = '';

  if (elenco.length === 0) {
    tbody.innerHTML = '<tr><td colspan="9" style="text-align:center; color:var(--text-muted); padding:32px;">Nessun articolo presente in magazzino.</td></tr>';
    return;
  }

  const oggi = parseDataSolaData((alerts && alerts.oggi) || giornoOggi_()); // v12.11: giorno del server, non del browser
  const giorniConfig = (alerts && alerts.giorniAvviso) ? Number(alerts.giorniAvviso) : 30;
  const giorniPriorita = (alerts && alerts.giorniPriorita) ? Number(alerts.giorniPriorita) : 7;
  const MS_GIORNO = 24 * 60 * 60 * 1000;

  elenco.forEach(g => {
    // BUGFIX: le classi CSS reali definite in Stylesheet.html per evidenziare le righe
    // sono "tr-danger" (scaduti) e "tr-warning" (in scadenza) — vedi tr.tr-danger/tr.tr-warning.
    // Qui venivano invece assegnate le classi "scaduto"/"in-scadenza", inesistenti nel
    // CSS: la classe finiva comunque sull'elemento <tr>, ma senza nessuna regola di
    // stile corrispondente, quindi NESSUNA riga risultava mai evidenziata (né rossa né
    // arancione) nella tabella "Giacenze Correnti", nonostante il calcolo della scadenza
    // fosse corretto.
    //
    // NOVITÀ - Priorità di Utilizzo (FEFO): un lotto non ancora scaduto, ma con scadenza
    // entro la soglia più stretta "Giorni Priorità" (Impostazioni), viene evidenziato in
    // ROSSO (classe "tr-priority") invece che nel semplice arancione "in scadenza": segnala
    // che va usato PRIMA degli altri lotti dello stesso articolo. Oltre quella soglia, ma
    // ancora entro la soglia generale di preavviso, resta il tradizionale arancione.
    let rigaClasse = '';
    let priorita = false;
    if (g.scadenza) {
      // BUGFIX FUSO ORARIO: vedi parseDataSolaData() sopra. Con new Date(g.scadenza) su
      // browser con fuso orario indietro rispetto a UTC, questa riga poteva classificare
      // erroneamente un lotto come "Scaduto"/"In Scadenza" con un giorno di scarto.
      const d = parseDataSolaData(g.scadenza);
      // Nota: il controllo esplicito "d &&" evita che una scadenza non valida/vuota
      // (d === null) venga confrontata con Date tramite coercizione numerica implicita
      // (null <= oggetto Date equivale a 0 <= timestamp, sempre vero): senza questo
      // controllo un lotto con scadenza non valida risulterebbe erroneamente evidenziato
      // come "In Scadenza".
      // v10: confronto in GIORNI di calendario (arrotondati), non in millisecondi: con
      // oggi + N*24h un lotto in scadenza esattamente tra N giorni veniva escluso quando
      // l'intervallo attraversa il cambio ora solare/legale.
      if (d) {
        const gm = Math.round((d.getTime() - oggi.getTime()) / MS_GIORNO);
        if (gm < 0) rigaClasse = 'tr-danger';
        else if (gm <= giorniPriorita) { rigaClasse = 'tr-priority'; priorita = true; }
        else if (gm <= giorniConfig) rigaClasse = 'tr-warning';
      }
    }

    const tr = document.createElement('tr');
    if (rigaClasse) tr.className = rigaClasse;

    let azioniAdmin = '';
    if (IS_ADMIN) {
      azioniAdmin = `
        <td style="text-align:center; white-space:nowrap; gap:6px;">
          <button class="btn btn-secondary btn-sm" data-action="modifica" style="padding:4px 8px; font-size:12px;">✏️ Modifica</button>
          <button class="btn btn-danger btn-sm" data-action="elimina" style="padding:4px 8px; font-size:12px;">🗑️ Elimina</button>
        </td>
      `;
    } else {
      azioniAdmin = `<td style="color:var(--text-muted); font-size:12px; text-align:center;">-</td>`;
    }

    // Pulsanti di movimento rapido, visibili a TUTTI gli utenti (non solo Admin):
    // portano direttamente alla tab Carico/Scarico con i dati della riga già precompilati.
    // v12.10: un articolo esaurito (quantità 0) non ha nulla da scaricare: solo Carico.
    const azioniMovimento = `
      <td style="text-align:center; white-space:nowrap;">
        <button class="btn btn-success btn-sm" data-action="carico" style="padding:4px 8px; font-size:12px;">📥 Carico</button>
        ${g.esaurito ? '' : '<button class="btn btn-primary btn-sm" data-action="scarico" style="padding:4px 8px; font-size:12px;">📤 Scarico</button>'}
      </td>
    `;

    const notaIcona = g.note ? ` <span title="${escapeHtml(g.note)}" style="cursor:help;">📝</span>` : '';

    // BUGFIX: i dati della riga vengono passati via dataset (proprietà DOM), non più
    // interpolati dentro attributi onclick="...('...')". In precedenza un apostrofo in
    // Codice/Descrizione/Lotto/Note (es. "D'Amico") chiudeva prematuramente la stringa
    // JS generata, causando un SyntaxError silenzioso e pulsanti che sembravano "morti".
    // Il dataset non ha questo problema: il browser gestisce il valore come stringa,
    // senza mai doverlo "reinterpretare" come codice JavaScript.
    tr.dataset.codice = g.codice;
    tr.dataset.descrizione = g.descrizione;
    tr.dataset.tipo = g.tipo;
    tr.dataset.lotto = g.lotto || '';
    tr.dataset.scadenza = g.scadenza || '';
    tr.dataset.quantita = g.quantita || 0;
    tr.dataset.scortaMinima = Number(g.scortaMinima || 0);
    tr.dataset.note = g.note || '';
    if (g.esaurito) tr.dataset.esaurito = '1'; // v12.10
    tr.dataset.noteProdotto = g.noteProdotto || ''; // v10: nota di ANAGRAFICA (Prodotti), non quella del lotto

    // BUGFIX SICUREZZA (Stored XSS): il testo del badge (g.tipo) era già correttamente
    // passato da escapeHtml(), ma il valore usato per COSTRUIRE il nome della classe CSS
    // (class="badge ${...}") veniva interpolato SENZA alcun escaping. Il campo Tipo può
    // arrivare da dati salvati tramite una chiamata diretta all'API backend (che aggira
    // il <select> a scelta fissa del form) contenente un valore come
    // x" onmouseover="alert(1) : senza escaping questo rompe l'attributo class="..."
    // e inietta un gestore di evento HTML eseguito nel browser di chiunque apra questa
    // tabella. La correzione di fondo è ora in Magazzino.js (validazione server-side del
    // Tipo contro un elenco chiuso); questo escapeHtml() resta comunque come seconda
    // barriera di difesa, anche per righe salvate prima di quella correzione.
    tr.innerHTML = `
      <td><strong>${escapeHtml(g.codice)}</strong></td>
      <td>${escapeHtml(g.descrizione)}${notaIcona}</td>
      <td><span class="badge ${escapeHtml(String(g.tipo).toLowerCase())}">${escapeHtml(g.tipo)}</span></td>
      <td>${g.esaurito ? '<span style="color:var(--text-muted);">—</span>' : `<span style="font-family:monospace; background:var(--bg-soft); padding:2px 6px; border-radius:4px;">${escapeHtml(g.lotto || 'N.D.')}</span>`}</td>
      <td>${g.esaurito ? '<span style="color:var(--text-muted);">—</span>' : formattaDataItaliana(g.scadenza)}${priorita ? ' <span class="badge priorita" title="Priorità di utilizzo: usare questo lotto prima degli altri">Usare prima</span>' : ''}</td>
      <td style="text-align:right;">${g.esaurito ? '<span class="badge" style="background:var(--red-soft); color:var(--red); font-size:11px; padding:2px 8px; border-radius:4px;">Esaurito</span>' : `<strong>${g.quantita}</strong>`}</td>
      <td style="font-size:11px; color:var(--text-muted);">${formattaDataOraItaliana(g.ultimoAggiornamento)}</td>
      ${azioniMovimento}
      ${azioniAdmin}
    `;
    tbody.appendChild(tr);
  });
}

// PULSANTE PDF GIACENZE
const btnStampaPDF = document.getElementById('btnStampaPDF');
if (btnStampaPDF) {
  btnStampaPDF.addEventListener('click', eseguiStampaPdfGiacenze);
}

// BUGFIX: unico gestore di click "delegato" sul tbody, al posto degli attributi
// onclick generati per ogni riga (vedi commento sopra in renderizzaTabellaGiacenze).
// Legge i dati dal dataset della riga (tr) più vicina al pulsante cliccato.
const tabellaGiacenzeBody = document.querySelector('#tabellaGiacenze tbody');
if (tabellaGiacenzeBody) {
  tabellaGiacenzeBody.addEventListener('click', function(e) {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const tr = btn.closest('tr');
    if (!tr) return;
    const d = tr.dataset;
    switch (btn.dataset.action) {
      case 'modifica':
        apriModaleModifica(d.codice, d.descrizione, d.tipo, d.scortaMinima, d.noteProdotto, d.esaurito ? null : { lotto: d.lotto, scadenza: d.scadenza, quantitaAttesa: Number(d.quantita) });
        break;
      case 'elimina':
        eseguiEliminaArticolo(d.codice, d.descrizione);
        break;
      case 'carico':
        vaiACaricoConDati(d.codice, d.descrizione, d.tipo, d.lotto, d.scadenza, d.scortaMinima);
        break;
      case 'scarico':
        vaiAScaricoConDati(d.codice, d.lotto, d.scadenza);
        break;
    }
  });
}

const thGiacenzeScadenza = document.getElementById('thGiacenzeScadenza');
if (thGiacenzeScadenza) {
  thGiacenzeScadenza.addEventListener('click', () => {
    if (giacenzeSortDir === null) giacenzeSortDir = 'asc';
    else if (giacenzeSortDir === 'asc') giacenzeSortDir = 'desc';
    else giacenzeSortDir = null;
    
    document.querySelectorAll('#tabellaGiacenze th .sort-icon').forEach(i => i.textContent = '');
    aggiornaIndicatoreOrdinamento('thGiacenzeScadenza', giacenzeSortDir);
    // BUGFIX: riordinare per scadenza azzerava, senza motivo, un eventuale filtro di
    // ricerca già digitato in "cercaGiacenze" (renderizzava sempre l'elenco COMPLETO
    // localGiacenze, ignorando il filtro attivo). Si usa ora la stessa funzione
    // centralizzata che applica ordinamento E filtro corrente insieme.
    applicaFiltroGiacenzeCorrente_();
  });
}

// BUGFIX: la ricerca live "cercaGiacenze" e il ricaricamento dati (init/carico/scarico/
// modifica/elimina/refresh Dashboard) erano due percorsi indipendenti che non si
// parlavano: ogni volta che arrivavano dati freschi dal server, la tabella veniva
// ri-renderizzata con l'elenco COMPLETO (applicaOrdinamentoGiacenze(localGiacenze)),
// perdendo silenziosamente un'eventuale ricerca già digitata dall'utente. Centralizzando
// qui la logica di filtro, ogni punto del codice che aggiorna localGiacenze può
// semplicemente richiamare questa funzione: il filtro attualmente scritto in
// "cercaGiacenze" (se presente) resta sempre applicato ai dati più recenti.
/** Numeri generali e pezzi per categoria, ricavati dalle giacenze già caricate. */
function renderizzaRiepilogo_() {
  const numeri = document.getElementById('numeriMagazzino'), box = document.getElementById('categorieBox');
  if (!numeri || !box) return;
  const it = n => Number(n).toLocaleString('it-IT'), perTipo = {};
  let pezzi = 0;
  localGiacenze.forEach(g => { const q = Number(g.quantita) || 0; pezzi += q; perTipo[g.tipo || 'Varie'] = (perTipo[g.tipo || 'Varie'] || 0) + q; });
  const articoli = new Set(localGiacenze.map(g => g.codice)).size;
  numeri.innerHTML = [['Articoli', articoli, localEsauriti.length ? localEsauriti.length + (localEsauriti.length === 1 ? ' esaurito' : ' esauriti') : IS_ADMIN ? 'Tutti disponibili' : 'Disponibili ora'], ['Lotti', localGiacenze.length, 'Presenti ora']]
    .map(n => `<div class="widget-alert"><div class="num">${it(n[1])}</div><div class="label">${n[0]}</div><div class="label descr">${n[2]}</div></div>`).join('');
  const tipi = Object.keys(perTipo).sort((a, b) => perTipo[b] - perTipo[a]);
  box.style.display = pezzi ? 'block' : 'none';
  const classe = t => 'cat-' + (['farmaco', 'presidi', 'alimentari'].includes(t.toLowerCase()) ? t.toLowerCase() : 'varie');
  document.getElementById('categorieFascia').innerHTML = tipi.map(t => `<i class="${classe(t)}" style="flex:${perTipo[t]}"></i>`).join('');
  document.getElementById('categorieLegenda').innerHTML = tipi.map(t => `<span><i class="${classe(t)}"></i>${escapeHtml(t)} <b>${it(perTipo[t])}</b> (${pezzi ? Math.round(perTipo[t] / pezzi * 100) : 0}%)</span>`).join('');
  const oggi = new Date().toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  document.getElementById('testataData').textContent = oggi.charAt(0).toUpperCase() + oggi.slice(1);
}
document.querySelectorAll('[data-vai]').forEach(b => b.addEventListener('click', () => document.querySelector(`.nav-btn[data-tab="${b.dataset.vai}"]`).click()));

function applicaFiltroGiacenzeCorrente_() {
  renderizzaRiepilogo_();
  const inputEl = document.getElementById('cercaGiacenze');
  const query = inputEl ? inputEl.value.toLowerCase().trim() : '';
  const filtrate = query
    ? localGiacenze.filter(g =>
        g.codice.toLowerCase().includes(query) ||
        g.descrizione.toLowerCase().includes(query) ||
        (g.lotto && g.lotto.toLowerCase().includes(query)) ||
        g.tipo.toLowerCase().includes(query)
      )
    : localGiacenze;
  // v12.10: in coda anche gli articoli esauriti (quantità 0), soggetti alla stessa ricerca (no lotto: non hanno giacenze).
  const esauriti = localEsauriti
    .filter(p => !query ||
      String(p.codice).toLowerCase().includes(query) ||
      String(p.descrizione).toLowerCase().includes(query) ||
      String(p.tipo).toLowerCase().includes(query))
    .map(p => ({
      codice: p.codice, descrizione: p.descrizione, tipo: p.tipo, lotto: '', scadenza: '', quantita: 0,
      ultimoAggiornamento: '', note: '', scortaMinima: p.scortaMinima, noteProdotto: p.noteProdotto, esaurito: true
    }));
  renderizzaTabellaGiacenze(applicaOrdinamentoGiacenze(filtrate).concat(esauriti), localAlerts);
}

const inputCercaGiacenze = document.getElementById('cercaGiacenze');
if (inputCercaGiacenze) {
  inputCercaGiacenze.addEventListener('input', applicaFiltroGiacenzeCorrente_);
}

// BUGFIX: la Dashboard non veniva mai ricaricata dal server dopo il primo avvio (vedi
// nav-btn "dashboard" più sopra). Questa funzione rilegge Giacenze e Avvisi dal backend e
// aggiorna tutta la Dashboard (riepilogo, pannello priorità/scadenze, sotto-scorta e
// tabella Giacenze), riapplicando anche un eventuale filtro di ricerca già attivo.
function ricaricaDashboardDalServer_() {
  // v12: UNA sola chiamata (getDashboard) al posto di getGiacenze + getAlerts.
  // v12.2: se il backend pubblicato è vecchio e non conosce getDashboard ("Azione non riconosciuta"),
  // si ricade sulle due chiamate separate invece di lasciare la Dashboard senza aggiornamenti.
  google.script.run
    .withSuccessHandler(d => {
      // BUGFIX v12.8: nessun controllo sulla FORMA della risposta prima di usarla. Con il
      // backend fornito getDashboard restituisce sempre {giacenze, alerts} validi (un
      // eventuale errore interno fa fallire l'intera richiesta e passa dal
      // withFailureHandler), ma un endpoint personalizzato, un proxy che altera il payload, o
      // una futura modifica di getDashboard non allineata su entrambi i lati potrebbe
      // restituire ok:true con dati incompleti. Senza questo controllo, applicaFiltroGiacenzeCorrente_()
      // andava in TypeError non gestito dentro renderizzaTabellaGiacenze (elenco.length su
      // undefined), lasciando la Dashboard rotta SENZA alcun messaggio d'errore (a differenza
      // del percorso withFailureHandler, che invece lo mostra). Si tratta qui una risposta
      // malformata come il caso "backend vecchio senza getDashboard": si ricade sulle due
      // chiamate separate invece di lasciare la Dashboard in uno stato inconsistente.
      if (!d || !Array.isArray(d.giacenze) || !d.alerts) {
        console.error('Risposta di getDashboard incompleta o malformata:', d);
        ricaricaDashboardLegacy_();
        return;
      }
      mostraDatiNonAggiornati_('');
      localGiacenze = d.giacenze;
      localAlerts = d.alerts;
      localEsauriti = d.prodottiEsauriti || [];
      renderizzaDashboard(d.alerts);
      applicaFiltroGiacenzeCorrente_();
      popolaTendinaScarico(localGiacenze);
    })
    .withFailureHandler(err => {
      console.error('Errore nel ricaricamento della Dashboard:', err);
      if (String((err && err.message) || '').indexOf('Azione non riconosciuta') !== -1) ricaricaDashboardLegacy_();
      else mostraDatiNonAggiornati_(err.message);
    })
    .getDashboard();
}

function mostraDatiNonAggiornati_(motivo) {
  const box = document.getElementById('datiNonAggiornati');
  if (!box) return;
  box.textContent = motivo ? '⚠ Aggiornamento non riuscito: le quantità qui sotto potrebbero essere vecchie. ' + motivo : '';
  box.style.display = motivo ? 'block' : 'none';
}

function ricaricaDashboardLegacy_() {
  google.script.run
    .withSuccessHandler(giacenze => {
      localGiacenze = giacenze;
      applicaFiltroGiacenzeCorrente_();
      popolaTendinaScarico(localGiacenze);
    })
    .withFailureHandler(err => console.error('Errore nel ricaricamento delle giacenze:', err))
    .getGiacenze();
  google.script.run
    .withSuccessHandler(alerts => {
      localAlerts = alerts;
      renderizzaDashboard(alerts);
      applicaFiltroGiacenzeCorrente_();
    })
    .withFailureHandler(err => console.error('Errore nel ricaricamento degli avvisi:', err))
    .getAlerts();
}

const btnInviaNotificaScadenze = document.getElementById('btnInviaNotificaScadenze');
if (btnInviaNotificaScadenze) {
  btnInviaNotificaScadenze.addEventListener('click', () => {
    btnInviaNotificaScadenze.disabled = true;
    btnInviaNotificaScadenze.textContent = 'Invio in corso...';
    google.script.run
      .withSuccessHandler(res => {
        btnInviaNotificaScadenze.disabled = false;
        btnInviaNotificaScadenze.textContent = '📧 Invia Notifica Scadenze';
        if (res.inviata) {
          alert(`Notifica inviata a ${res.destinatari} destinatario/i (${res.totaleSegnalati} prodotto/i segnalati).` +
            (res.nonRecapitati ? `\n\nATTENZIONE: ${res.nonRecapitati} destinatario/i NON raggiunto/i (vedi Esecuzioni in Apps Script).` : ''));
        } else {
          alert(res.motivo || 'Nessuna notifica inviata.');
        }
      })
      .withFailureHandler(err => {
        btnInviaNotificaScadenze.disabled = false;
        btnInviaNotificaScadenze.textContent = '📧 Invia Notifica Scadenze';
        alert('Errore durante l\'invio della notifica: ' + err.message);
      })
      .inviaNotificaScadenze();
  });
}


// v12.5: id di richiesta per Carico/Scarico. Resta lo stesso finché l'operazione non riesce (anche se la risposta
// si perde per timeout): riprovando con gli stessi dati il server riconosce la richiesta già registrata e non
// la duplica. Se i dati cambiano si genera un nuovo id.
const richiesteInSospeso_ = {};
function idRichiesta_(tipo, dati) {
  const firma = JSON.stringify(dati);
  const r = richiesteInSospeso_[tipo];
  if (r && r.firma === firma) return r.id;
  const grezzo = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : (Date.now().toString(36) + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2));
  const id = String(grezzo).replace(/[^A-Za-z0-9-]/g, '').slice(0, 64).padEnd(8, '0');
  richiesteInSospeso_[tipo] = { firma: firma, id: id };
  return id;
}

const formCarico = document.getElementById('formCarico');
if (formCarico) {
  formCarico.addEventListener('submit', function(e) {
    e.preventDefault();
    // v12.11: <input type="number"> lascia digitare "1e2" (=100): si accettano solo cifre, come fa il backend.
    if (!/^\d+$/.test(String(document.getElementById('caricoQuantita').value).trim())) {
      alert('La quantità deve essere un numero intero positivo (solo cifre).');
      return;
    }
    // v12.11: una scadenza già passata è quasi sempre un refuso (anno sbagliato): si chiede conferma.
    const scadInserita = document.getElementById('caricoScadenza').value;
    if (scadInserita && scadInserita < giornoOggi_()) {
      const dScad = parseDataSolaData(scadInserita);
      if (!confirm('La data di scadenza (' + (dScad ? dScad.toLocaleDateString('it-IT') : scadInserita) + ') è GIÀ PASSATA: il lotto risulterà scaduto.\n\nConfermi il carico?')) return;
    }
    const btn = this.querySelector('button[type=submit]');
    btn.disabled = true; btn.textContent = 'Registrazione in corso...';

    const dati = {
      codice: document.getElementById('caricoCodice').value,
      descrizione: document.getElementById('caricoDescrizione').value,
      tipo: document.getElementById('caricoTipo').value,
      lotto: document.getElementById('caricoLotto').value,
      scadenza: document.getElementById('caricoScadenza').value,
      quantita: document.getElementById('caricoQuantita').value,
      scortaMinima: document.getElementById('caricoScortaMinima').value,
      note: document.getElementById('caricoNote').value
    };
    dati.idRichiesta = idRichiesta_('carico', dati);

    const invia = () => google.script.run
      .withSuccessHandler(res => {
        if (res.richiedeConferma && confirm(res.messaggio)) { dati[res.richiedeConferma] = true; invia(); return; }
        btn.disabled = false; btn.textContent = '📥 Conferma Carico Merci';
        if (res.success) {
          delete richiesteInSospeso_.carico; // v12.9: prima l'id restava: un secondo carico identico entro 30 min veniva scartato come "già registrato"
          this.reset();
          // Il reset riporta "Categoria / Tipo" alla prima opzione: riallinea di
          // conseguenza l'obbligatorietà del campo Lotto (vedi aggiornaObbligoLottoCarico_).
          aggiornaObbligoLottoCarico_();
          if (res.refreshNecessario) init();
          localGiacenze = res.nuoveGiacenze || localGiacenze;
          if (res.nuoviProdottiEsauriti) localEsauriti = res.nuoviProdottiEsauriti;
          if (res.nuoviAlerts) { localAlerts = res.nuoviAlerts; renderizzaDashboard(res.nuoviAlerts); }
          applicaFiltroGiacenzeCorrente_();
          popolaTendinaScarico(localGiacenze);
          alert((res.giaRegistrata ? 'Questo carico risultava già registrato: non è stato ripetuto.' : 'Carico registrato con successo.') +
            // v12.11: l'Operatore non può cambiare la Scorta Minima di un articolo già censito: prima la soglia veniva scartata in silenzio.
            (res.scortaMinimaIgnorata ? '\n\nATTENZIONE: la Scorta Minima NON è stata modificata (resta ' + res.scortaMinimaAttuale + '): per un articolo già censito può cambiarla solo un Amministratore.' : ''));
        }
      })
      .withFailureHandler(err => {
        btn.disabled = false; btn.textContent = '📥 Conferma Carico Merci';
        alert('Errore durante il carico: ' + err.message);
      })
      .eseguiCarico(dati);
    invia();
  });
}

// Codice già in anagrafica: descrizione e categoria si compilano da sole.
const caricoCodiceInput_ = document.getElementById('caricoCodice');
if (caricoCodiceInput_) {
  caricoCodiceInput_.addEventListener('change', function () {
    const cod = this.value.trim().toUpperCase();
    const noto = localGiacenze.concat(localEsauriti).find(a => a.codice === cod);
    if (!noto) return;
    const desc = document.getElementById('caricoDescrizione');
    if (!desc.value.trim()) { desc.value = noto.descrizione; caricoTipoSelect_.value = noto.tipo; aggiornaObbligoLottoCarico_(); }
  });
}

const btnResetCarico = document.getElementById('btnResetCarico');
if (btnResetCarico) {
  btnResetCarico.addEventListener('click', function() {
    if (formCarico) formCarico.reset();
    aggiornaObbligoLottoCarico_();
  });
}

const formScarico = document.getElementById('formScarico');
if (formScarico) {
  // Per consegne e resi il destinatario è obbligatorio (lo verifica anche il server).
  const aggiornaDestinatario_ = causale => {
    const serve = causale === 'Consegna' || causale === 'Reso';
    document.getElementById('scaricoDestinatario').required = serve;
    document.getElementById('scaricoDestinatarioObbligo').style.display = serve ? 'inline' : 'none';
  };
  document.getElementById('scaricoCausale').addEventListener('change', function () { aggiornaDestinatario_(this.value); });
  // Data dello scarico: propone oggi finché l'utente non la cambia (anche se la pagina resta aperta dal giorno prima).
  const campoData = document.getElementById('scaricoData');
  let dataCambiata = false;
  const proponiData_ = () => { campoData.max = giornoItalia_(); if (!dataCambiata) campoData.value = campoData.max; };
  campoData.addEventListener('input', () => { dataCambiata = true; });
  ['pointerenter', 'focusin'].forEach(ev => formScarico.addEventListener(ev, proponiData_));
  proponiData_();
  formScarico.addEventListener('reset', function () { scaricoScadenzaScelta_ = ''; aggiornaDestinatario_(''); dataCambiata = false; setTimeout(proponiData_); });
  formScarico.addEventListener('submit', function(e) {
    e.preventDefault();
    if (!/^\d+$/.test(String(document.getElementById('scaricoQuantita').value).trim())) { // v12.11: vedi Carico
      alert('La quantità deve essere un numero intero positivo (solo cifre).');
      return;
    }
    const btn = this.querySelector('button[type=submit]');
    btn.disabled = true; btn.textContent = 'Registrazione in corso...';

    const dati = {
      codice: document.getElementById('inputScaricoCodice').value,
      lotto: document.getElementById('inputScaricoLotto').value,
      quantita: document.getElementById('scaricoQuantita').value,
      dataScarico: dataCambiata ? campoData.value : '', // vuota = oggi, secondo il server
      causale: document.getElementById('scaricoCausale').value,
      destinatario: document.getElementById('scaricoDestinatario').value,
      note: document.getElementById('scaricoNote').value
    };
    if (scaricoScadenzaScelta_) dati.scadenza = scaricoScadenzaScelta_;
    dati.idRichiesta = idRichiesta_('scarico', dati);

    const invia = () => google.script.run
      .withSuccessHandler(res => {
        if (res.richiedeConferma && confirm(res.messaggio)) { dati[res.richiedeConferma] = true; invia(); return; }
        btn.disabled = false; btn.textContent = '📤 Conferma Scarico Merci';
        if (res.success) {
          delete richiesteInSospeso_.scarico;
          scaricoScadenzaScelta_ = '';
          this.reset();
          if (document.getElementById('selectScaricoRapido')) document.getElementById('selectScaricoRapido').value = "";
          if (res.refreshNecessario) init();
          localGiacenze = res.nuoveGiacenze || localGiacenze;
          if (res.nuoviProdottiEsauriti) localEsauriti = res.nuoviProdottiEsauriti;
          if (res.nuoviAlerts) { localAlerts = res.nuoviAlerts; renderizzaDashboard(res.nuoviAlerts); }
          applicaFiltroGiacenzeCorrente_();
          popolaTendinaScarico(localGiacenze);
          alert(res.giaRegistrata ? 'Questo scarico risultava già registrato: non è stato ripetuto.' : 'Scarico registrato con successo' + (dati.dataScarico ? ', con data ' + formattaDataItaliana(dati.dataScarico) : '') + '.');
        }
      })
      .withFailureHandler(err => {
        btn.disabled = false; btn.textContent = '📤 Conferma Scarico Merci';
        alert(/^Scarico NON/.test(err.message) ? '⚠️ ' + err.message : 'Errore durante lo scarico: ' + err.message);
      })
      .eseguiScarico(dati);
    invia();
  });
}

// GESTIONE STORICO MOVIMENTI
const formFiltroStorico = document.getElementById('formFiltroStorico');
if (formFiltroStorico) {
  formFiltroStorico.addEventListener('submit', function(e) {
    e.preventDefault();
    storicoSortDir = document.getElementById('storicoFiltroOrdine').value;
    const query = document.getElementById('storicoFiltroRicerca').value;
    eseguiCaricaStorico(query);
  });
}

const btnResetStorico = document.getElementById('btnResetStorico');
if (btnResetStorico) {
  btnResetStorico.addEventListener('click', function() {
    document.getElementById('storicoFiltroRicerca').value = '';
    document.getElementById('storicoDal').value = '';
    document.getElementById('storicoAl').value = '';
    document.getElementById('storicoFiltroOperazione').value = 'DEFAULT';
    document.getElementById('storicoFiltroOrdine').value = 'desc';
    storicoSortDir = 'desc';
    eseguiCaricaStorico('');
  });
}

// query: testo di ricerca da filtrare per Codice Articolo O Descrizione (vuoto = tutti).
// aggiungi: se true, richiede la pagina SUCCESSIVA e la accoda a quelle già mostrate
// (usato dal pulsante "Carica altre"); se false/omesso, riparte da zero (nuova ricerca,
// cambio filtro, refresh dopo un'operazione) e rilegge anche il Tipo Operazione
// attualmente selezionato, così la ricerca e il filtro restano "congelati" per tutte
// le pagine successive caricate con "Carica altre".
function eseguiCaricaStorico(query, aggiungi) {
  const tbody = document.querySelector('#tabellaStorico tbody');
  if (!tbody) return;
  // v10: "Carica altre" non può sovrapporsi a un caricamento in corso, ma una NUOVA ricerca/
  // filtro/reset non viene più scartata in silenzio: prevale e le risposte vecchie vengono ignorate.
  if (aggiungi && storicoCaricamentoInCorso) return;
  const richiestaId = ++storicoRichiestaId;
  storicoCaricamentoInCorso = true;

  const offsetRichiesto = aggiungi ? storicoOffset : 0;

  if (!aggiungi) {
    storicoQueryCorrente = query || '';
    storicoOperazioneCorrente = document.getElementById('storicoFiltroOperazione').value;
    storicoOrdineCorrente = storicoSortDir;
    storicoDal = document.getElementById('storicoDal').value;
    storicoAl = document.getElementById('storicoAl').value;
    storicoOffset = 0;
    storicoAncora = null;
    storicoDatiCorrenti = [];
    if (tbody.rows.length > 1) tbody.style.opacity = '.45';
    else tbody.innerHTML = '<tr><td colspan="10" style="text-align:center; color:var(--text-muted); padding:24px;">Caricamento storico in corso...</td></tr>';
  }
  aggiornaBottoneCaricaAltriStorico_(true);

  google.script.run
    .withSuccessHandler(risultato => {
      if (richiestaId !== storicoRichiestaId) return; // risposta superata
      tbody.style.opacity = '';
      storicoDatiCorrenti = aggiungi ? storicoDatiCorrenti.concat(risultato.righe) : risultato.righe;
      storicoOffset = offsetRichiesto + risultato.righe.length;
      if (!aggiungi) storicoAncora = risultato.ancora || null;
      storicoHaAltri = risultato.haAltri;
      storicoTotaleRighe = risultato.totale;
      storicoCaricamentoInCorso = false;

      // La ricerca (Codice/Descrizione) e il Tipo Operazione sono già stati applicati
      // dal backend: qui resta solo da ordinare per data i dati già ricevuti.
      const datiOrdinati = applicaOrdinamentoStorico(storicoDatiCorrenti);
      aggiornaIndicatoreOrdinamento('thStoricoData', storicoSortDir);
      renderizzaTabellaStorico(datiOrdinati);
      aggiornaBottoneCaricaAltriStorico_(false);
    })
    .withFailureHandler(err => {
      if (richiestaId !== storicoRichiestaId) return;
      tbody.style.opacity = '';
      storicoCaricamentoInCorso = false;
      if (!aggiungi) {
        // BUGFIX: err.message veniva inserito qui senza escapeHtml(), a differenza dello
        // stesso identico pattern usato poco più sotto in aggiornaListaBackup(). Nessun
        // messaggio d'errore attuale del backend incorpora testo digitato dall'utente,
        // quindi non risultava sfruttabile oggi, ma l'incoerenza lasciava aperta una falla
        // XSS "silenziosa": bastava che un futuro messaggio di errore includesse per
        // errore un valore proveniente dall'utente (es. il codice cercato) perché
        // diventasse iniettabile. Si applica qui lo stesso escaping già usato altrove.
        tbody.innerHTML = `<tr><td colspan="10" style="text-align:center; color:var(--red); padding:24px;">Errore caricamento: ${escapeHtml(err.message)}</td></tr>`;
      } else {
        alert('Errore nel caricamento di altri movimenti: ' + err.message);
      }
      aggiornaBottoneCaricaAltriStorico_(false);
    })
    .getStoricoMovimenti(storicoQueryCorrente, storicoOperazioneCorrente, offsetRichiesto, STORICO_PAGE_SIZE, storicoOrdineCorrente, aggiungi ? storicoAncora : null, storicoDal, storicoAl);
}

// Aggiorna testo/stato del pulsante "Carica altre" e il contatore delle righe mostrate.
// caricamentoInCorso: true mentre è in volo una richiesta al backend (disabilita il
// pulsante e mostra un'etichetta di attesa).
function aggiornaBottoneCaricaAltriStorico_(caricamentoInCorso) {
  const btn = document.getElementById('btnCaricaAltriStorico');
  const contatore = document.getElementById('storicoContatore');
  if (!btn) return;

  if (caricamentoInCorso) {
    btn.disabled = true;
    btn.textContent = '⏱️ Caricamento...';
    btn.style.display = (storicoDatiCorrenti.length === 0) ? 'none' : 'inline-block';
    return;
  }

  btn.disabled = false;
  btn.textContent = '⬇️ Carica altre';
  btn.style.display = storicoHaAltri ? 'inline-block' : 'none';

  if (contatore) {
    contatore.textContent = storicoTotaleRighe > 0
      ? `Mostrati ${storicoDatiCorrenti.length} di ${storicoTotaleRighe} movimenti`
      : '';
  }
}

const btnCaricaAltriStorico = document.getElementById('btnCaricaAltriStorico');
if (btnCaricaAltriStorico) {
  btnCaricaAltriStorico.addEventListener('click', () => {
    eseguiCaricaStorico(storicoQueryCorrente, true);
  });
}

// v10: l'ordinamento è applicato dal SERVER (parametro "ordine"), così "Più vecchi prima"
// parte davvero dai movimenti più vecchi e la paginazione resta coerente. Il riordino locale
// (che dipendeva anche dal parsing delle date) non serve più.
function applicaOrdinamentoStorico(elenco) {
  return elenco;
}

function renderizzaTabellaStorico(rows) {
  const tbody = document.querySelector('#tabellaStorico tbody');
  if (!tbody) return;
  tbody.innerHTML = '';

  if (rows.length === 0) {
    tbody.innerHTML = '<tr><td colspan="10" style="text-align:center; color:var(--text-muted); padding:24px;">Nessun movimento trovato per i filtri selezionati.</td></tr>';
    return;
  }

  rows.forEach(r => {
    const tr = document.createElement('tr');
    let badgeClasse = escapeHtml(String(r.movimento).toLowerCase());
    let coloreQta = 'var(--text-main)';
    if (r.movimento === 'CARICO') coloreQta = 'var(--green)';
    
    tr.innerHTML = `
      <td style="white-space:nowrap; font-size:12px; color:var(--text-muted);">${r.dataScarico && r.dataScarico !== String(r.data).slice(0, 10) ? `<strong style="display:block; color:var(--text-main);">Uscito il ${formattaDataItaliana(r.dataScarico)}</strong>registrato ` : ''}${formattaDataOraItaliana(r.data)}</td>
      <td><span class="badge ${badgeClasse}">${escapeHtml(r.movimento)}</span></td>
      <td><strong>${escapeHtml(r.codice)}</strong></td>
      <td>${escapeHtml(r.descrizione)}</td>
      <td><span class="badge ${escapeHtml(String(r.tipo).toLowerCase())}">${escapeHtml(r.tipo)}</span></td>
      <td><span style="font-family:monospace; background:var(--bg-soft); padding:2px 4px; border-radius:4px;">${escapeHtml(r.lotto || '-')}</span></td>
      <td style="font-size:12px;">${formattaDataItaliana(r.scadenza)}</td>
      <td style="text-align:right; font-weight:600; color:${coloreQta}">${r.quantita || 0}</td>
      <td style="text-align:right; font-family:monospace; color:var(--text-muted);">${r.quantitaResidua !== "" ? r.quantitaResidua : '-'}</td>
      <td style="font-size:12px; max-width:220px; overflow:hidden; text-overflow:ellipsis;" title="${escapeHtml(r.causale ? r.causale + (r.destinatario ? ' → ' + r.destinatario : '') + ' / ' : '')}${escapeHtml(r.utente)} / Note: ${escapeHtml(r.note)}">
        ${r.causale ? `<strong style="display:block; font-size:12px;">${escapeHtml(r.causale)}${r.destinatario ? ' → ' + escapeHtml(r.destinatario) : ''}</strong>` : ''}
        <span style="color:var(--cyan); display:block; font-size:11px;">${escapeHtml(r.utente)}</span>
        <span style="color:var(--text-muted); display:block; margin-top:2px; font-size:11px;">${escapeHtml(r.note)}</span>
      </td>
    `;
    tbody.appendChild(tr);
  });
}

// Il click sull'intestazione "Data e Ora" inverte l'ordine e ricarica dal server.
const thStoricoData = document.getElementById('thStoricoData');
if (thStoricoData) {
  thStoricoData.addEventListener('click', () => {
    storicoSortDir = (storicoSortDir === 'desc') ? 'asc' : 'desc';
    if(document.getElementById('storicoFiltroOrdine')) {
      document.getElementById('storicoFiltroOrdine').value = storicoSortDir;
    }

    aggiornaIndicatoreOrdinamento('thStoricoData', storicoSortDir);
    // v10: cambiare l'ordine richiede una nuova lettura dal server (riparte dalla prima pagina).
    eseguiCaricaStorico(storicoQueryCorrente);
  });
}

function scaricaFileFlusso_(res) {
  if (!res || !res.contenuto) { alert('Errore generazione export report.'); return; }
  const blob = new Blob([res.contenuto], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = res.nomeFile;
  document.body.appendChild(a); a.click();
  document.body.removeChild(a); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const btnExportGiacenze = document.getElementById('btnExportGiacenze');
if (btnExportGiacenze) {
  btnExportGiacenze.addEventListener('click', () => {
    google.script.run
      .withSuccessHandler(scaricaFileFlusso_)
      // BUGFIX: nessun withFailureHandler -> un errore backend (es. sessione scaduta o
      // quota superata) falliva in modo del tutto silenzioso, il pulsante non dava
      // alcun riscontro e l'utente non capiva perché il download non partiva.
      .withFailureHandler(err => alert('Errore durante l\'esportazione: ' + err.message))
      .esportaGiacenzeCSV();
  });
}

const formExportStorico = document.getElementById('formExportStorico');
if (formExportStorico) {
  formExportStorico.addEventListener('submit', function(e) {
    e.preventDefault();
    const cod = document.getElementById('exportStoricoCodice').value;
    google.script.run
      .withSuccessHandler(scaricaFileFlusso_)
      .withFailureHandler(err => alert('Errore durante l\'esportazione: ' + err.message))
      .esportaStoricoCSV(cod, document.getElementById('exportDal').value, document.getElementById('exportAl').value);
  });
}

const formImpostazioni = document.getElementById('formImpostazioni');
if (formImpostazioni) {
  formImpostazioni.addEventListener('submit', function(e) {
    e.preventDefault();
    const giorni = this.querySelector('[name=giorniAvviso]').value;
    const giorniPriorita = this.querySelector('[name=giorniPriorita]').value;
    const btn = this.querySelector('button[type=submit]');

    // Validazione lato client: la soglia di priorità è per definizione un sottoinsieme
    // della soglia generale di preavviso, quindi non ha senso che sia più ampia. Si
    // verifica qui prima di chiamare il backend, per un feedback immediato (la stessa
    // regola è comunque applicata anche lato server, vedi salvaImpostazioniScadenza).
    if (Number(giorniPriorita) > Number(giorni)) {
      alert('La Soglia Priorità di Utilizzo non può essere maggiore della Soglia Pre-Avviso Scadenza.');
      return;
    }

    btn.disabled = true; btn.textContent = 'Salvataggio...';

    // Le due soglie sono salvate con UNA SOLA chiamata atomica (salvaImpostazioniScadenza),
    // non con due chiamate separate in sequenza: con due chiamate, salvare prima l'una e
    // poi l'altra creerebbe una finestra in cui solo una delle due è aggiornata, facendo
    // fallire per errore una validazione incrociata legittima (es. abbassare entrambe le
    // soglie insieme) a seconda solo dell'ordine delle chiamate. Vedi il commento su
    // salvaImpostazioniScadenza() in Alerts.js per il dettaglio.
    google.script.run
      .withSuccessHandler(() => {
        btn.disabled = false; btn.textContent = '💾 Salva Impostazioni';
        alert('Configurazione aggiornata.');
        init();
      })
      .withFailureHandler(err => {
        btn.disabled = false; btn.textContent = '💾 Salva Impostazioni';
        alert('Errore: ' + err.message);
      })
      .salvaImpostazioniScadenza({
        giorniAvviso: giorni, giorniPriorita: giorniPriorita,
        notificheAttive: this.querySelector('[name=notificheAttive]').checked,
        oraNotifica: this.querySelector('[name=oraNotifica]').value,
        destinatari: this.querySelector('[name=destinatari]').value
      });
  });
}

function aggiornaListaBackup() {
  const tbody = document.querySelector('#tabellaBackup tbody');
  if (!tbody) return;
  tbody.innerHTML = '<tr><td colspan="3" style="color:var(--text-muted);">Aggiornamento registro copie...</td></tr>';

  google.script.run.withSuccessHandler(elenco => {
    tbody.innerHTML = '';
    if (elenco.length === 0) {
      tbody.innerHTML = '<tr><td colspan="3" style="color:var(--text-muted); text-align:center;">Nessun backup trovato.</td></tr>';
      return;
    }
    elenco.forEach(b => {
      const tr = document.createElement('tr');
      const dStr = new Date(b.data).toLocaleString('it-IT');
      // BUGFIX: il pulsante "Ripristina" usava un attributo onclick="eseguiRipristinoBackup(...)"
      // inline, ma eseguiRipristinoBackup è definita dentro la closure di avviaApp_() e non
      // era mai stata esposta su window: gli attributi onclick vengono risolti nello scope
      // globale, quindi ogni click generava un ReferenceError silenzioso in console e il
      // ripristino non partiva mai. Si usa qui lo stesso pattern già corretto altrove nel
      // file (dataset + event delegation) invece di un handler inline.
      tr.dataset.backupId = b.id;
      tr.innerHTML = `
        <td><strong class="backup-tipo">${/^Backup_Auto_/.test(b.nome) ? 'Automatico' : /^Backup_Emergenza_/.test(b.nome) ? 'Di emergenza' : 'Manuale'}</strong><span class="backup-nome">${escapeHtml(b.nome)}</span></td>
        <td><span style="font-family:monospace; font-size:11px; color:var(--text-muted);">${dStr}</span></td>
        <td style="text-align:right; white-space:nowrap;">
          <a href="${escapeHtml(b.url)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="padding:2px 8px; font-size:12px; text-decoration:none; display:inline-block; margin-right:4px;">👁️ Esamina</a>
          <button type="button" class="btn btn-warning btn-sm" data-action="ripristina" style="padding:2px 8px; font-size:12px;">🔄 Ripristina</button>
        </td>
      `;
      tbody.appendChild(tr);
    });
  })
  // BUGFIX: senza withFailureHandler, un errore nel recupero della lista backup (rete,
  // sessione, permessi Drive) lasciava la tabella bloccata sul messaggio "Aggiornamento
  // registro copie..." indefinitamente, senza mai informare l'utente del problema.
  .withFailureHandler(err => {
    tbody.innerHTML = `<tr><td colspan="3" style="color:var(--red); text-align:center;">Errore nel caricamento dei backup: ${escapeHtml(err.message)}</td></tr>`;
  })
  .elencoBackup();
}

const tabellaBackupBody = document.querySelector('#tabellaBackup tbody');
if (tabellaBackupBody) {
  tabellaBackupBody.addEventListener('click', function(e) {
    const btn = e.target.closest('button[data-action="ripristina"]');
    if (!btn) return;
    const tr = btn.closest('tr');
    if (!tr) return;
    eseguiRipristinoBackup(tr.dataset.backupId);
  });
}

const btnCreaBackup = document.getElementById('btnCreaBackup');
if (btnCreaBackup) {
  btnCreaBackup.addEventListener('click', () => {
    btnCreaBackup.disabled = true; btnCreaBackup.textContent = 'Generazione copia...';
    google.script.run
      .withSuccessHandler(res => {
        btnCreaBackup.disabled = false; btnCreaBackup.textContent = '🛡️ Crea backup adesso';
        if (res.ok) { alert(`Copia creata con successo:\n"${res.nome}"`); aggiornaListaBackup(); }
      })
      .withFailureHandler(err => {
        btnCreaBackup.disabled = false; btnCreaBackup.textContent = '🛡️ Crea backup adesso';
        alert('Errore: ' + err.message);
      })
      .backupManuale();
  });
}

// RIPRISTINO GUIDATO: prima il confronto tra dati attuali e backup, poi una conferma esplicita.
let ripScelto_ = null, ripInCorso_ = false;
function chiudiRipristino_() {
  if (ripInCorso_) return;
  ripScelto_ = null;
  document.getElementById('modaleRipristino').classList.remove('active');
}
function eseguiRipristinoBackup(id) {
  const el = i => document.getElementById(i), corpo = el('ripCorpo');
  ripScelto_ = id;
  corpo.innerHTML = '<p>Leggo il contenuto del backup...</p>';
  el('ripConsenso').hidden = true; el('ripConferma').value = ''; el('btnConfermaRipristino').disabled = true; el('btnConfermaRipristino').textContent = 'Ripristina';
  el('modaleRipristino').classList.add('active');
  callApi('anteprimaBackup', { fileId: id }).then(a => {
    if (ripScelto_ !== id) return; // finestra chiusa o altro backup scelto nel frattempo
    const n = v => Number(v).toLocaleString('it-IT'), giorno = v => (v ? new Date(v.replace(' ', 'T')).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' }) : 'nessuno');
    const riga = (nome, x, y) => `<tr><th scope="row">${nome}</th><td>${x}</td><td${x === y ? '' : ' class="diverso"'}>${y}</td></tr>`;
    corpo.innerHTML = `<p>Backup del <strong>${escapeHtml(new Date(a.data).toLocaleString('it-IT'))}</strong></p>
      <table class="rip-confronto"><thead><tr><td></td><th scope="col">Adesso</th><th scope="col">Nel backup</th></tr></thead><tbody>
      ${riga('Articoli', n(a.adesso.articoli), n(a.backup.articoli))}${riga('Lotti', n(a.adesso.lotti), n(a.backup.lotti))}${riga('Pezzi', n(a.adesso.pezzi), n(a.backup.pezzi))}${riga('Movimenti', n(a.adesso.movimenti), n(a.backup.movimenti))}${riga('Ultimo movimento', giorno(a.adesso.ultimo), giorno(a.backup.ultimo))}</tbody></table>
      ${a.movimentiDopo ? `<p class="rip-avviso">${a.movimentiDopo === 1 ? 'Un movimento registrato' : n(a.movimentiDopo) + ' movimenti registrati'} dopo questo backup non ci ${a.movimentiDopo === 1 ? 'sarà' : 'saranno'} più.</p>` : ''}
      <p>Cambiano solo articoli, giacenze e storico. Utenti, impostazioni, logo e home restano come sono. Prima viene creata una copia di emergenza, per tornare indietro.</p>`;
    el('ripConsenso').hidden = false;
  }).catch(err => { if (ripScelto_ === id) corpo.innerHTML = `<p class="rip-avviso">Backup non leggibile: ${escapeHtml(err.message)}</p>`; });
}
document.querySelectorAll('[data-rip-chiudi]').forEach(b => b.addEventListener('click', chiudiRipristino_));
document.addEventListener('keydown', e => { if (e.key === 'Escape') chiudiRipristino_(); });
const ripConfermato_ = () => document.getElementById('ripConferma').value.trim().toUpperCase() === 'CONFERMA';
document.getElementById('ripConferma').addEventListener('input', () => { document.getElementById('btnConfermaRipristino').disabled = !ripConfermato_(); });
document.getElementById('btnConfermaRipristino').addEventListener('click', e => {
  const btn = e.target, id = ripScelto_;
  if (!id || ripInCorso_ || !ripConfermato_()) return;
  ripInCorso_ = true; btn.disabled = true; btn.textContent = 'Ripristino in corso, non chiudere...'; document.getElementById('ripConferma').disabled = true;
  const fine = () => { ripInCorso_ = false; document.getElementById('ripConferma').disabled = false; chiudiRipristino_(); };
  callApi('ripristinaBackup', { fileId: id }).then(res => {
    fine();
    alert('Ripristino completato. Articoli, giacenze e storico sono quelli del backup.' + (res.registrato ? '' : '\n\nAttenzione: non è stato possibile annotarlo nel registro dei ripristini.') + (res.backupEmergenza ? '\n\nPer tornare a com\'era prima, ripristina la copia di emergenza:\n' + res.backupEmergenza : ''));
    init(); // ricarica tutto dal server
    const nav = document.querySelector('.nav-btn[data-tab="dashboard"]');
    if (nav) nav.click();
  }).catch(err => { fine(); alert('Ripristino non riuscito: ' + err.message); });
});

// REGISTRO DEI RIPRISTINI
function caricaRipristini_() {
  const tbody = document.querySelector('#tabellaRipristini tbody'), messaggio = t => { tbody.innerHTML = `<tr><td colspan="4">${escapeHtml(t)}</td></tr>`; };
  messaggio('Lettura in corso...');
  callApi('elencoRipristini').then(r => {
    if (!r.length) return messaggio('Nessun ripristino eseguito.');
    tbody.innerHTML = r.map(x => `<tr><td>${escapeHtml(new Date(x.data.replace(' ', 'T')).toLocaleString('it-IT'))}</td><td>${escapeHtml(x.utente)}</td><td class="backup-nome">${escapeHtml(x.backup)}</td><td class="backup-nome">${escapeHtml(x.emergenza)}</td></tr>`).join('');
  }).catch(err => messaggio('Registro non letto: ' + err.message));
}

// BACKUP AUTOMATICO
const formBackup_ = document.getElementById('formBackup');
function mostraBackup_(i) {
  const c = formBackup_.elements;
  c.attivo.checked = i.attivo; c.frequenza.value = i.frequenza; c.ora.value = i.ora; c.copie.value = i.copie;
  const s = document.getElementById('bkStato');
  s.textContent = i.errore || (i.attivo ? 'Attivo: ' + (i.frequenza === 'settimana' ? 'ogni settimana' : 'ogni giorno') + ', dalle ore ' + i.ora + '. Restano le ultime ' + i.copie + ' copie automatiche.' : 'Spento: le copie si creano solo a mano.');
  s.classList.toggle('errore', !!i.errore);
}
function caricaImpostazioniBackup_() {
  const btn = formBackup_.querySelector('button');
  callApi('impostazioniBackup').then(i => { mostraBackup_(i); btn.disabled = false; })
    .catch(err => { document.getElementById('bkStato').textContent = 'Impostazioni non lette: ' + err.message; });
}
formBackup_.addEventListener('submit', e => {
  e.preventDefault();
  const c = formBackup_.elements, btn = formBackup_.querySelector('button');
  btn.disabled = true;
  callApi('salvaImpostazioniBackup', { attivo: c.attivo.checked, frequenza: c.frequenza.value, ora: c.ora.value, copie: c.copie.value })
    .then(i => { mostraBackup_(i); alert(i.attivo ? 'Backup automatico attivo.' : 'Backup automatico spento.'); })
    .catch(err => alert('Impostazioni non salvate: ' + err.message))
    .finally(() => { btn.disabled = false; });
});

let lottoInModifica_ = null; // riga di giacenza aperta nella finestra; null per gli articoli esauriti
function apriModaleModifica(codice, descrizione, tipo, scortaMinima, note, lotto) {
  lottoInModifica_ = lotto || null;
  document.getElementById('modificaLottoBox').hidden = !lotto;
  document.getElementById('modificaLottoBox').disabled = !lotto;
  document.getElementById('modificaLotto').value = lotto ? lotto.lotto : '';
  document.getElementById('modificaQuantita').value = lotto ? lotto.quantitaAttesa : '';
  document.getElementById('modificaLottoScadenza').textContent = lotto && lotto.scadenza ? '(scadenza ' + formattaDataItaliana(lotto.scadenza) + ')' : '';
  document.getElementById('modificaCodice').value = codice;
  document.getElementById('modificaDescrizione').value = descrizione;
  document.getElementById('modificaTipo').value = tipo;
  document.getElementById('modificaScortaMinima').value = scortaMinima;
  document.getElementById('modificaNote').value = note;
  document.getElementById('modaleModificaArticolo').classList.add('active');
}

const btnAnnullaModale = document.getElementById('btnAnnullaModaleModifica');
if (btnAnnullaModale) {
  btnAnnullaModale.addEventListener('click', () => {
    document.getElementById('modaleModificaArticolo').classList.remove('active');
  });
}
const btnCloseModale = document.getElementById('closeModaleModifica');
if (btnCloseModale) {
  btnCloseModale.addEventListener('click', () => {
    document.getElementById('modaleModificaArticolo').classList.remove('active');
  });
}

const formModifica = document.getElementById('formModificaArticolo');
if (formModifica) {
  formModifica.addEventListener('submit', function(e) {
    e.preventDefault();
    const codice = document.getElementById('modificaCodice').value;
    const descrizione = document.getElementById('modificaDescrizione').value;
    const tipo = document.getElementById('modificaTipo').value;
    const scortaMinima = document.getElementById('modificaScortaMinima').value;
    const note = document.getElementById('modificaNote').value;
    let rettifica;
    if (lottoInModifica_) {
      const nuovoLotto = document.getElementById('modificaLotto').value.trim().toUpperCase(), nuovaQuantita = document.getElementById('modificaQuantita').value.trim();
      if (!/^\d+$/.test(nuovaQuantita)) { alert('La quantità deve essere un numero intero, da 0 in su.'); return; }
      if (nuovoLotto !== lottoInModifica_.lotto.trim().toUpperCase() || Number(nuovaQuantita) !== lottoInModifica_.quantitaAttesa) {
        if (Number(nuovaQuantita) === 0 && !confirm('Con quantità 0 questo lotto viene tolto dalle giacenze. Confermi?')) return;
        rettifica = Object.assign({ nuovoLotto: nuovoLotto, nuovaQuantita: nuovaQuantita }, lottoInModifica_);
      }
    }
    const btnSalva = this.querySelector('button[type=submit]');
    if (btnSalva) btnSalva.disabled = true; // v12.4: evita il doppio invio (due righe MODIFICA nello Storico)
    const riabilita = () => { if (btnSalva) btnSalva.disabled = false; };

    google.script.run
      .withSuccessHandler(res => {
        riabilita();
        if (res.success) {
          document.getElementById('modaleModificaArticolo').classList.remove('active');
          if (res.refreshNecessario) init();
          localGiacenze = res.nuoveGiacenze || localGiacenze;
          if (res.nuoviProdottiEsauriti) localEsauriti = res.nuoviProdottiEsauriti;
          if (res.nuoviAlerts) { localAlerts = res.nuoviAlerts; renderizzaDashboard(res.nuoviAlerts); }
          applicaFiltroGiacenzeCorrente_();
          popolaTendinaScarico(localGiacenze);
          alert('Articolo aggiornato.');
          if (document.querySelector('.nav-btn[data-tab="storico"]').classList.contains('active')) {
            const query = document.getElementById('storicoFiltroRicerca').value;
            eseguiCaricaStorico(query);
          }
        }
      })
      .withFailureHandler(err => { riabilita(); alert('Errore: ' + err.message); })
      .salvaModificaArticolo(codice, descrizione, tipo, scortaMinima, note, rettifica);
  });
}

/** REPORT PDF: dati freschi dal server, documento creato nel browser (report-pdf.js) e scaricato. */
function scaricaReport_(btnId, tipo) {
  const btn = document.getElementById(btnId), testo = btn.textContent;
  btn.disabled = true; btn.textContent = '⏱️ Preparazione...';
  const fine = err => { btn.disabled = false; btn.textContent = testo; if (err) alert('Errore nella creazione del PDF: ' + err.message); };
  google.script.run
    .withSuccessHandler(dati => { Promise.resolve().then(() => window.ReportPdf.scarica(tipo, dati)).then(() => fine(), fine); })
    .withFailureHandler(fine)
    .getDashboard();
}
function eseguiStampaPdfGiacenze() { scaricaReport_('btnStampaPDF', 'giacenze'); }
function eseguiStampaPdfSottoScorta() { scaricaReport_('btnStampaPdfSottoScorta', 'sottoScorta'); }

const btnStampaPdfSottoScorta = document.getElementById('btnStampaPdfSottoScorta');
if (btnStampaPdfSottoScorta) {
  btnStampaPdfSottoScorta.addEventListener('click', eseguiStampaPdfSottoScorta);
}

let eliminazioneInCorso_ = false;
function eseguiEliminaArticolo(codice, descrizione) {
  const quantitaResidua = localGiacenze
    .filter(g => g.codice === codice)
    .reduce((tot, g) => tot + (Number(g.quantita) || 0), 0);

  let msg = 'Eliminare definitivamente l\'articolo "' + codice + '"?';
  if (quantitaResidua > 0) msg += '\n\n⚠️ Attenzione: sono presenti ancora ' + quantitaResidua + ' unità.';
  
  if (!confirm(msg)) return;

  if (eliminazioneInCorso_) return; // v12.4: un solo invio alla volta
  eliminazioneInCorso_ = true;

  google.script.run.withSuccessHandler(res => {
    eliminazioneInCorso_ = false;
    if (res.success) {
      if (res.refreshNecessario) init();
          localGiacenze = res.nuoveGiacenze || localGiacenze;
          if (res.nuoviProdottiEsauriti) localEsauriti = res.nuoviProdottiEsauriti;
      if (res.nuoviAlerts) { localAlerts = res.nuoviAlerts; renderizzaDashboard(res.nuoviAlerts); }
      applicaFiltroGiacenzeCorrente_();
      popolaTendinaScarico(localGiacenze);
      alert('Articolo eliminato.');
      if (document.querySelector('.nav-btn[data-tab="storico"]').classList.contains('active')) {
        const query = document.getElementById('storicoFiltroRicerca').value;
        eseguiCaricaStorico(query);
      }
    }
  }).withFailureHandler(err => { eliminazioneInCorso_ = false; alert('Errore: ' + err.message); }).eliminaArticoloCompleto(codice);
}

    init();
  };

  // All'avvio: se esiste già una sessione salvata, prova ad entrare direttamente.
  // Se il token risultasse nel frattempo scaduto/non valido, la prima chiamata API
  // (init, dentro avviaApp_ -> init()) fallirà e riportiamo l'utente al login.
  //
  // BUGFIX CRITICO: questo blocco veniva eseguito PRIMA che window.avviaApp_ (assegnato
  // qualche riga sopra) e lo shim di google.script.run (sezione 2, anch'esso più sopra
  // nel file originale) fossero definiti. entraNellApp_() -> avviaApp_() falliva quindi
  // con "ReferenceError: avviaApp_ is not defined" per QUALSIASI utente che riapriva
  // l'app con una sessione già salvata in localStorage (cioè in pratica ogni utente dopo
  // il primo login, ad ogni refresh o riapertura della pagina): l'app restava bloccata
  // su una schermata vuota/rotta, senza alcun dato caricato e senza che nessun pulsante
  // funzionasse. Il primo login (via OTP) non manifestava il problema perché
  // entraNellApp_() viene invocata lì dentro un .then() asincrono, quando ormai l'intero
  // script (compresa questa assegnazione) è già stato eseguito per intero. Spostando il
  // tentativo di auto-login qui, DOPO che avviaApp_ e lo shim sono stati definiti,
  // l'auto-login funziona sia al primo che agli avvii successivi.
  // LOGO DELL'ENTE: pubblico, perché compare già nella pagina di accesso. L'ultimo visto resta sul dispositivo e appare subito.
  const LOGO_MAX_ = 45000; // caratteri: sta in una cella di Google Sheets (limite 50.000)
  function mostraLogo_(dati) {
    document.querySelectorAll('.logo-ente').forEach(i => { if (dati) i.src = dati; else i.removeAttribute('src'); i.hidden = !dati; });
    const vuoto = document.getElementById('logoVuoto'), rimuovi = document.getElementById('btnRimuoviLogo');
    if (vuoto) vuoto.style.display = dati ? 'none' : 'block';
    if (rimuovi) rimuovi.style.display = dati ? 'inline-block' : 'none';
    try { if (dati) localStorage.setItem('mc_logo', dati); else localStorage.removeItem('mc_logo'); } catch (e) {}
  }
  /** Riduce l'immagine finché sta nel limite. Il passaggio da canvas elimina anche script e dati nascosti nel file. */
  const preparaLogo_ = file => riduciImmagine_(file, { w: 480, h: 240, max: LOGO_MAX_ }, [['image/png'], ['image/webp', 0.88]], /^image\/(png|jpeg|webp|svg\+xml)$/);
  function riduciImmagine_(file, limiti, tipi, ammessi) {
    return new Promise((ok, ko) => {
      if (!ammessi.test(file.type)) return ko(new Error('Formato non accettato: scegli un\'immagine PNG, JPG o WEBP.'));
      if (file.size > 10 * 1024 * 1024) return ko(new Error('Immagine troppo grande: massimo 10 MB.'));
      const lettore = new FileReader();
      lettore.onerror = () => ko(new Error('Impossibile leggere il file.'));
      lettore.onload = () => {
        const img = new Image();
        img.onerror = () => ko(new Error('Il file non è un\'immagine valida.'));
        img.onload = () => {
          const w = img.naturalWidth || 480, h = img.naturalHeight || 240, tela = document.createElement('canvas');
          for (let scala = Math.min(1, limiti.w / w, limiti.h / h); w * scala >= 24; scala *= 0.85) {
            tela.width = Math.max(1, Math.round(w * scala)); tela.height = Math.max(1, Math.round(h * scala));
            tela.getContext('2d').drawImage(img, 0, 0, tela.width, tela.height);
            for (const [tipo, qualita] of tipi) {
              const dati = tela.toDataURL(tipo, qualita);
              if (dati.indexOf('data:' + tipo) === 0 && dati.length <= limiti.max) return ok(dati);
            }
          }
          ko(new Error('Non riesco a ridurre abbastanza questa immagine: provane una più semplice.'));
        };
        img.src = lettore.result;
      };
      lettore.readAsDataURL(file);
    });
  }
  // NOME DEL MAGAZZINO: si legge insieme al logo; l'ultimo visto appare subito.
  let nomeSalvato_ = false;
  const campoNome_ = document.getElementById('campoNome'), btnSalvaNome_ = document.getElementById('btnSalvaNome');
  function mostraNome_(nome) {
    const n = nome || 'Magazzino';
    document.querySelectorAll('.nome-magazzino').forEach(e => { e.textContent = n; });
    document.title = n; // usato anche dai report PDF
    if (document.activeElement !== campoNome_) campoNome_.value = n;
    try { localStorage.setItem('mc_nome', n); } catch (e) {}
  }
  try { mostraNome_(localStorage.getItem('mc_nome')); } catch (e) {}
  document.getElementById('formNome').addEventListener('submit', e => {
    e.preventDefault(); btnSalvaNome_.disabled = true;
    callApi('salvaNome', { nome: campoNome_.value })
      .then(r => { nomeSalvato_ = true; mostraNome_(r.nome); campoNome_.value = r.nome; alert('Nome aggiornato.'); })
      .catch(err => alert('Nome non salvato: ' + err.message))
      .finally(() => { btnSalvaNome_.disabled = false; });
  });
  let logoSalvato_ = false; // una lettura partita prima di un salvataggio non deve rimettere il logo vecchio
  try { mostraLogo_(localStorage.getItem('mc_logo') || ''); } catch (e) {}
  grezzoFetch_('getLogo', {}, false).then(r => { if (!logoSalvato_) mostraLogo_((r && r.logo) || ''); if (!nomeSalvato_ && r && r.nome) mostraNome_(r.nome); }).catch(() => {});

  const fileLogo_ = document.getElementById('fileLogo'), btnScegliLogo_ = document.getElementById('btnScegliLogo'), btnRimuoviLogo_ = document.getElementById('btnRimuoviLogo');
  function salvaLogo_(dati, messaggio) {
    [btnScegliLogo_, btnRimuoviLogo_].forEach(b => { b.disabled = true; });
    return callApi('salvaLogo', { logo: dati })
      .then(() => { logoSalvato_ = true; mostraLogo_(dati); alert(messaggio); })
      .catch(err => alert('Logo non salvato: ' + err.message))
      .finally(() => { [btnScegliLogo_, btnRimuoviLogo_].forEach(b => { b.disabled = false; }); });
  }
  btnScegliLogo_.addEventListener('click', () => fileLogo_.click());
  fileLogo_.addEventListener('change', () => {
    const file = fileLogo_.files[0]; fileLogo_.value = '';
    if (file) preparaLogo_(file).then(dati => salvaLogo_(dati, 'Logo aggiornato.')).catch(err => alert(err.message));
  });
  btnRimuoviLogo_.addEventListener('click', () => { if (confirm('Vuoi togliere il logo?')) salvaLogo_('', 'Logo rimosso.'); });

  // HOME DI PRESENTAZIONE: pubblica e facoltativa. L'ultima vista resta sul dispositivo e appare subito.
  const homeEl_ = document.getElementById('homePubblica'), IMMAGINE_ = /^data:image\/(png|webp|jpeg);base64,[A-Za-z0-9+\/]+={0,2}$/;
  const el_ = (tag, testo) => { const x = document.createElement(tag); if (testo) x.textContent = testo; return x; };
  /* AVANTI E INDIETRO DEL BROWSER: ogni vista (home, accesso, schede) lascia una voce nella cronologia. */
  function segnaVista_(v, alPostoDi) {
    if (vistaDaStoria_ || (!alPostoDi && history.state && history.state.vista === v)) return;
    history[alPostoDi ? 'replaceState' : 'pushState']({ vista: v }, '', '#' + v);
  }
  function schedaPermessa_(nome) {
    const b = /^[a-z]+$/.test(nome || '') && document.querySelector(`.nav-btn[data-tab="${nome}"]`);
    return b && !(b.classList.contains('admin-only') && document.body.dataset.role !== 'Admin') ? b : null;
  }
  const dentro_ = () => appEl.classList.contains('visible'), homeAccesa_ = () => !!(homeCorrente_ && homeCorrente_.attiva);
  function aggiornaVoceHome_() { document.getElementById('btnVaiHome').hidden = !homeAccesa_(); }
  window.addEventListener('popstate', ev => {
    let v = (ev.state && ev.state.vista) || location.hash.slice(1); if (v === 'anteprima') v = 'home';
    vistaDaStoria_ = true;
    try {
      if (homeEl_.classList.contains('anteprima')) chiudiAnteprima_();
      if (v === 'presentazione' && homeAccesa_()) mostraHome_(homeCorrente_);
      else if (dentro_()) { homeEl_.hidden = true; const b = schedaPermessa_(v); if (b && !b.classList.contains('active')) b.click(); }
      else vaiAlLogin_();
    } finally { vistaDaStoria_ = false; }
  });
  let homeCorrente_ = null, homeSalvata_ = false, homeModulo_ = ['', '', '', ''];
  /* Calendario: solo date da oggi in poi; il giorno scelto filtra l'elenco. */
  let calEventi_ = [], calMese_ = '', calScelto_ = '';
  const oggiIso_ = () => new Date().toLocaleDateString('en-CA'), dataLocale_ = iso => { const [a, m, g] = iso.split('-').map(Number); return new Date(a, m - 1, g); };
  const spostaMese_ = n => { const [a, m] = calMese_.split('-').map(Number), d = new Date(a, m - 1 + n, 1); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); };
  function impostaCalendario_(c) {
    c = c || {};
    const oggi = oggiIso_();
    document.getElementById('homeCalendario').hidden = document.getElementById('calVai').hidden = !c.attivo;
    document.getElementById('calTitolo').textContent = c.titolo || 'Calendario delle donazioni';
    document.getElementById('calInfo').textContent = c.info || '';
    calEventi_ = (c.eventi || []).filter(x => /^\d{4}-\d{2}-\d{2}$/.test(x.data) && x.data >= oggi).sort((a, b) => (a.data + a.inizio).localeCompare(b.data + b.inizio));
    calScelto_ = ''; calMese_ = (calEventi_.length ? calEventi_[0].data : oggi).slice(0, 7);
    const box = document.getElementById('calProssima'), x = calEventi_[0]; box.textContent = ''; box.hidden = !x;
    if (x) {
      const d = dataLocale_(x.data), tra = Math.round((d - dataLocale_(oggi)) / 864e5), corpo = el_('div');
      corpo.append(el_('small', 'Prossima donazione: ' + (tra === 0 ? 'oggi' : tra === 1 ? 'domani' : 'tra ' + tra + ' giorni')), el_('strong', d.toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' }) + (orarioData_(x) ? ', ' + orarioData_(x) : '')), el_('p', x.luogo));
      if (x.note) corpo.append(el_('p', x.note));
      box.append(quadroData_(x), corpo);
    }
    disegnaCalendario_();
  }
  const orarioData_ = x => x.inizio ? (x.fine ? 'dalle ' + x.inizio + ' alle ' + x.fine : 'dalle ' + x.inizio) : '';
  function quadroData_(x) {
    const d = dataLocale_(x.data), t = el_('time'); t.dateTime = x.data;
    t.append(el_('b', String(d.getDate())), el_('span', d.toLocaleDateString('it-IT', { month: 'short' }))); return t;
  }
  document.getElementById('calVai').addEventListener('click', () => document.getElementById('homeCalendario').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }));
  function disegnaCalendario_() {
    const [anno, mese] = calMese_.split('-').map(Number), oggi = oggiIso_(), griglia = document.getElementById('calGriglia'), elenco = document.getElementById('calElenco');
    document.getElementById('calMese').textContent = new Date(anno, mese - 1, 1).toLocaleDateString('it-IT', { month: 'long', year: 'numeric' });
    document.getElementById('calPrima').disabled = calMese_ <= oggi.slice(0, 7);
    document.getElementById('calDopo').disabled = calMese_ >= (calEventi_.length ? calEventi_[calEventi_.length - 1].data : oggi).slice(0, 7);
    griglia.textContent = '';
    ['L', 'M', 'M', 'G', 'V', 'S', 'D'].forEach(x => griglia.append(el_('b', x)));
    for (let i = (new Date(anno, mese - 1, 1).getDay() + 6) % 7; i > 0; i--) griglia.append(el_('span'));
    for (let g = 1, n = new Date(anno, mese, 0).getDate(); g <= n; g++) {
      const iso = calMese_ + '-' + String(g).padStart(2, '0'), quanti = calEventi_.filter(x => x.data === iso).length, c = el_(quanti ? 'button' : 'span', String(g));
      if (quanti) {
        c.type = 'button'; c.setAttribute('aria-pressed', String(calScelto_ === iso));
        c.setAttribute('aria-label', dataLocale_(iso).toLocaleDateString('it-IT', { day: 'numeric', month: 'long' }) + ': donazione');
        c.addEventListener('click', () => { calScelto_ = calScelto_ === iso ? '' : iso; disegnaCalendario_(); });
      }
      if (iso < oggi) c.className = 'passato'; else if (iso === oggi) c.className = 'oggi';
      griglia.append(c);
    }
    elenco.textContent = '';
    const visti = calScelto_ ? calEventi_.filter(x => x.data === calScelto_) : calEventi_.slice(1, 7), restanti = calEventi_.length - 1 - visti.length;
    if (!calEventi_.length) elenco.append(el_('p', 'Al momento non ci sono date in programma.'));
    visti.forEach(x => {
      const d = dataLocale_(x.data), voce = el_('article'), corpo = el_('div');
      voce.className = 'cal-voce';
      corpo.append(el_('strong', d.toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' }) + (orarioData_(x) ? ', ' + orarioData_(x) : '')), el_('span', x.luogo));
      if (x.note) corpo.append(el_('p', x.note));
      voce.append(quadroData_(x), corpo); elenco.append(voce);
    });
    if (calScelto_) { const b = el_('button', 'Mostra tutte le prossime date'); b.type = 'button'; b.className = 'link-btn'; b.addEventListener('click', () => { calScelto_ = ''; disegnaCalendario_(); }); elenco.append(b); }
    else if (restanti > 0) elenco.append(el_('p', 'Altre ' + restanti + ' date in programma: scorri il calendario.'));
  }
  document.getElementById('calPrima').addEventListener('click', () => { calMese_ = spostaMese_(-1); calScelto_ = ''; disegnaCalendario_(); });
  document.getElementById('calDopo').addEventListener('click', () => { calMese_ = spostaMese_(1); calScelto_ = ''; disegnaCalendario_(); });

  /** Solo textContent e immagini verificate: i testi non possono contenere codice. */
  function disegnaHome_(h) {
    impostaCalendario_(h.calendario);
    const im = (h.immagini || []).map(x => IMMAGINE_.test(x) ? x : '');
    document.getElementById('homeNome').textContent = document.getElementById('homeTitolo').textContent = h.titolo || 'Magazzino';
    document.getElementById('homeSottotitolo').textContent = h.sottotitolo || '';
    document.getElementById('homeCopertina').style.backgroundImage = im[0] ? `linear-gradient(90deg, rgb(10 25 38 / .78), rgb(10 25 38 / .38)), url("${im[0]}")` : '';
    const riquadri = document.getElementById('homeRiquadri'); riquadri.textContent = '';
    (h.riquadri || []).forEach((r, i) => {
      if (!r.titolo && !r.testo && !im[i + 1]) return;
      const a = el_('article'), corpo = el_('div');
      if (im[i + 1]) { const g = el_('img'); g.src = im[i + 1]; g.alt = ''; a.append(g); }
      if (r.titolo) corpo.append(el_('h2', r.titolo));
      if (r.testo) corpo.append(el_('p', r.testo));
      if (corpo.childNodes.length) a.append(corpo);
      riquadri.append(a);
    });
    riquadri.hidden = !riquadri.childNodes.length;
    const c = h.contatti || {}, piede = document.getElementById('homeContatti'); piede.textContent = '';
    [['Indirizzo', c.indirizzo], ['Orari', c.orari], ['Telefono', c.telefono, 'tel:' + String(c.telefono || '').replace(/[^0-9+]/g, '')], ['Email', c.email, 'mailto:' + c.email]].forEach(([nome, valore, link]) => {
      if (!valore) return;
      const d = el_('div'), v = el_(link ? 'a' : 'span', valore); if (link) v.href = link;
      d.append(el_('b', nome), v); piede.append(d);
    });
    piede.hidden = !piede.childNodes.length;
  }
  function vaiAlLogin_(alPostoDi) {
    homeEl_.hidden = true; loginScreen.style.display = '';
    document.getElementById('btnTornaHome').hidden = !homeAccesa_();
    document.getElementById('loginEmail').focus(); segnaVista_('accesso', !!alPostoDi);
  }
  function mostraHome_(h, alPostoDi) {
    disegnaHome_(h); homeEl_.classList.toggle('sopra', dentro_()); homeEl_.hidden = false; homeEl_.scrollTop = 0; loginScreen.style.display = 'none';
    document.querySelectorAll('[data-home-accedi]').forEach(b => { b.textContent = dentro_() ? 'Torna al magazzino' : b.dataset.testo; });
    segnaVista_('presentazione', !!alPostoDi);
  }
  function chiudiAnteprima_() { homeEl_.classList.remove('anteprima'); homeEl_.hidden = true; document.querySelectorAll('[data-home-accedi]').forEach(b => { b.textContent = b.dataset.testo; }); }
  document.querySelectorAll('[data-home-accedi]').forEach(b => {
    b.dataset.testo = b.textContent;
    b.addEventListener('click', () => {
      if (homeEl_.classList.contains('anteprima')) { if (history.state && history.state.vista === 'anteprima') history.back(); else chiudiAnteprima_(); }
      else if (dentro_()) { homeEl_.hidden = true; segnaVista_(document.querySelector('.nav-btn.active').dataset.tab); }
      else vaiAlLogin_();
    });
  });
  ['btnTornaHome', 'btnVaiHome'].forEach(id => document.getElementById(id).addEventListener('click', () => mostraHome_(homeCorrente_)));
  function ricordaHome_(h) { homeCorrente_ = h; aggiornaVoceHome_(); try { localStorage.setItem('mc_home', JSON.stringify(h)); } catch (e) { try { localStorage.removeItem('mc_home'); } catch (x) {} } }

  const sessioneIniziale_ = leggiSessione_();
  try { homeCorrente_ = JSON.parse(localStorage.getItem('mc_home')); } catch (e) {}
  if (sessioneIniziale_ && sessioneIniziale_.token) { // già dentro: la home si aggiorna con calma, serve solo a «Torna alla home»
    setTimeout(() => grezzoFetch_('getHome', {}, false).then(h => { if (!homeSalvata_ && h) ricordaHome_(h); }).catch(() => {}), 2500);
  } else {
    if (homeAccesa_()) mostraHome_(homeCorrente_, true); else segnaVista_('accesso', true);
    const primaVisita = !homeCorrente_, sblocca = () => document.body.classList.remove('in-attesa');
    if (primaVisita) { document.body.classList.add('in-attesa'); setTimeout(sblocca, 5000); } // evita di mostrare l'accesso e subito dopo la home
    grezzoFetch_('getHome', {}, false).then(h => {
      if (homeSalvata_ || !h) return;
      ricordaHome_(h);
      if (appEl.classList.contains('visible')) return;
      const staEntrando = document.getElementById('loginEmail').value || document.getElementById('loginStepOtp').classList.contains('active');
      if (!h.attiva) { if (!homeEl_.hidden) vaiAlLogin_(true); document.getElementById('btnTornaHome').hidden = true; }
      else if (!homeEl_.hidden) disegnaHome_(h);
      else if (primaVisita && !staEntrando) mostraHome_(h, true);
      else document.getElementById('btnTornaHome').hidden = false;
    }).catch(() => {}).finally(sblocca);
  }

  // Modulo «Home pubblica» (Amministratori)
  const formHome_ = document.getElementById('formHome'), val_ = id => document.getElementById(id).value.trim();
  function mostraImmagineModulo_(i) {
    const box = formHome_.querySelector(`.home-immagine[data-indice="${i}"]`), g = box.querySelector('img'), dati = homeModulo_[i];
    if (dati) g.src = dati; else g.removeAttribute('src');
    g.hidden = !dati; box.querySelector('[data-togli]').hidden = !dati;
  }
  /** Una riga del modulo per ogni data del calendario. */
  function aggiungiRigaData_(x) {
    const riga = el_('div'), passata = x.data && x.data < oggiIso_(); riga.className = 'cal-riga' + (passata ? ' passata' : '');
    if (passata) riga.append(el_('em', 'Data passata: non compare più nella home.'));
    [['data', 'Data', 'date'], ['inizio', 'Dalle', 'time'], ['fine', 'Alle', 'time'], ['luogo', 'Luogo', 'text', 150], ['note', 'Note', 'text', 300]].forEach(([nome, testo, tipo, max]) => {
      const l = el_('label', testo), i = el_('input'); i.type = tipo; i.dataset.campo = nome; i.value = x[nome] || '';
      if (max) i.maxLength = max;
      if (nome === 'data' || nome === 'luogo') i.required = true;
      if (nome === 'luogo') l.className = 'luogo'; if (nome === 'note') l.className = 'nota';
      l.append(i); riga.append(l);
    });
    const b = el_('button', 'Togli'); b.type = 'button'; b.className = 'btn btn-secondary btn-sm'; b.addEventListener('click', () => riga.remove());
    riga.append(b); document.getElementById('calRighe').append(riga); return riga;
  }
  document.getElementById('btnAggiungiData').addEventListener('click', () => {
    const righe = document.querySelectorAll('.cal-riga'), ultima = righe[righe.length - 1], v = n => ultima ? ultima.querySelector(`[data-campo="${n}"]`).value : '';
    if (righe.length >= 100) return alert('Puoi inserire al massimo 100 date: togli quelle passate.');
    aggiungiRigaData_({ inizio: v('inizio'), fine: v('fine'), luogo: v('luogo') }).querySelector('input').focus(); // orario e luogo di solito si ripetono
  });
  function leggiModuloHome_() {
    return {
      calendario: { attivo: document.getElementById('calAttivo').checked, titolo: val_('hCalTitolo'), info: val_('hCalInfo'),
        eventi: Array.from(document.querySelectorAll('.cal-riga'), r => Object.fromEntries(Array.from(r.querySelectorAll('input'), i => [i.dataset.campo, i.value.trim()]))) },
      attiva: document.getElementById('homeAttiva').checked, titolo: val_('hTitolo'), sottotitolo: val_('hSottotitolo'),
      riquadri: [1, 2, 3].map(i => ({ titolo: val_('hTit' + i), testo: val_('hTxt' + i) })),
      contatti: { indirizzo: val_('hIndirizzo'), orari: val_('hOrari'), telefono: val_('hTelefono'), email: val_('hEmail') }, immagini: homeModulo_.slice()
    };
  }
  function riempiModuloHome_(h) {
    const c = h.contatti || {}, r = h.riquadri || [], metti = (id, v) => { document.getElementById(id).value = v || ''; };
    document.getElementById('homeAttiva').checked = !!h.attiva; metti('hTitolo', h.titolo); metti('hSottotitolo', h.sottotitolo);
    [1, 2, 3].forEach(i => { metti('hTit' + i, (r[i - 1] || {}).titolo); metti('hTxt' + i, (r[i - 1] || {}).testo); });
    metti('hIndirizzo', c.indirizzo); metti('hOrari', c.orari); metti('hTelefono', c.telefono); metti('hEmail', c.email);
    const k = h.calendario || {}; document.getElementById('calAttivo').checked = !!k.attivo; metti('hCalTitolo', k.titolo); metti('hCalInfo', k.info);
    document.getElementById('calRighe').textContent = ''; (k.eventi || []).forEach(aggiungiRigaData_);
    homeModulo_ = [0, 1, 2, 3].map(i => (h.immagini || [])[i] || ''); [0, 1, 2, 3].forEach(mostraImmagineModulo_);
  }
  const btnSalvaHome_ = document.getElementById('btnSalvaHome');
  let homeCaricata_ = false;
  document.querySelector('.nav-btn[data-tab="home"]').addEventListener('click', () => {
    if (homeCaricata_) return; // non si perde ciò che si sta scrivendo
    btnSalvaHome_.disabled = true; // senza i contenuti attuali un salvataggio li cancellerebbe
    grezzoFetch_('getHome', {}, false).then(h => { if (!homeCaricata_) { homeCaricata_ = true; riempiModuloHome_(h); } btnSalvaHome_.disabled = false; })
      .catch(err => alert('Impossibile leggere la home: ' + err.message + '\nRiapri questa pagina per riprovare.'));
  });
  formHome_.querySelectorAll('.home-immagine').forEach(box => {
    const i = Number(box.dataset.indice), file = box.querySelector('input'), scegli = box.querySelector('[data-scegli]');
    scegli.addEventListener('click', () => file.click());
    box.querySelector('[data-togli]').addEventListener('click', () => { homeModulo_[i] = ''; mostraImmagineModulo_(i); });
    file.addEventListener('change', () => {
      const f = file.files[0]; file.value = ''; if (!f) return;
      scegli.disabled = true;
      riduciImmagine_(f, i ? { w: 800, h: 800, max: 45000 } : { w: 1600, h: 1200, max: 130000 }, [['image/webp', 0.78], ['image/jpeg', 0.72]], /^image\/(png|jpeg|webp)$/)
        .then(dati => { homeModulo_[i] = dati; mostraImmagineModulo_(i); }).catch(err => alert(err.message)).finally(() => { scegli.disabled = false; });
    });
  });
  document.getElementById('btnAnteprimaHome').addEventListener('click', () => {
    disegnaHome_(leggiModuloHome_()); homeEl_.classList.add('anteprima'); homeEl_.hidden = false; homeEl_.scrollTop = 0;
    document.querySelectorAll('[data-home-accedi]').forEach(b => { b.textContent = 'Chiudi anteprima'; });
    segnaVista_('anteprima');
  });
  formHome_.addEventListener('submit', ev => {
    ev.preventDefault();
    const h = leggiModuloHome_();
    btnSalvaHome_.disabled = true;
    callApi('salvaHome', { home: h }).then(() => { homeSalvata_ = true; ricordaHome_(h); alert(h.attiva ? 'Home salvata: ora si vede prima dell\'accesso.' : 'Contenuti salvati. La home è spenta: si apre la pagina di accesso.'); })
      .catch(err => alert('Home non salvata: ' + err.message)).finally(() => { btnSalvaHome_.disabled = false; });
  });

  (function tentaAutoLogin_() {
    const sess = leggiSessione_();
    if (sess && sess.token) {
      entraNellApp_(sess);
    }
  })();
})();
