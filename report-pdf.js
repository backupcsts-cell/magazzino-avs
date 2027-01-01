/** REPORT-PDF.JS - Crea i report come veri file PDF (A4, testo selezionabile), senza librerie esterne né chiamate a Internet. */
(function (radice) {
  'use strict';
  // Larghezze dei caratteri Helvetica (codifica Windows-1252, da 32 a 255), in millesimi.
  const LARGHEZZE = { n: '278 278 355 556 556 889 667 191 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 278 278 584 584 584 556 1015 667 667 722 722 667 611 778 722 278 500 667 556 833 722 778 667 778 722 667 611 722 667 944 667 667 611 278 278 278 469 556 333 556 556 500 556 556 278 556 556 222 222 500 222 833 556 556 556 556 333 500 278 556 500 722 500 500 500 334 260 334 584 750 556 0 222 556 333 1000 556 556 333 1000 667 333 1000 0 611 0 0 222 222 333 333 350 556 1000 333 1000 500 333 944 0 500 667 278 333 556 556 556 556 260 556 333 737 370 556 584 333 737 552 400 549 333 333 333 576 537 333 333 333 365 556 834 834 834 611 667 667 667 667 667 667 1000 722 667 667 667 667 278 278 278 278 722 722 778 778 778 778 778 584 778 722 722 722 722 667 667 611 556 556 556 556 556 556 889 500 556 556 556 556 278 278 278 278 556 556 556 556 556 556 556 549 611 556 556 556 556 500 556 500'.split(' ').map(Number), b: '278 333 474 556 556 889 722 238 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 333 333 584 584 584 611 975 722 722 722 722 667 611 778 722 278 556 722 611 833 722 778 667 778 722 667 611 722 667 944 667 667 611 333 278 333 584 556 333 556 611 556 611 556 333 611 611 278 278 556 278 889 611 611 611 611 389 556 333 611 556 778 556 556 500 389 280 389 584 750 556 0 278 556 500 1000 556 556 333 1000 667 333 1000 0 611 0 0 278 278 500 500 350 556 1000 333 1000 556 333 944 0 500 667 278 333 556 556 556 556 280 556 333 737 370 556 584 333 737 552 400 549 333 333 333 576 556 333 333 333 365 556 834 834 834 611 722 722 722 722 722 722 1000 722 667 667 667 667 278 278 278 278 722 722 778 778 778 778 778 584 778 722 722 722 722 667 667 611 556 556 556 556 556 556 889 556 556 556 556 556 278 278 278 278 611 611 611 611 611 611 611 549 611 611 611 611 611 556 611 556'.split(' ').map(Number) };
  const CP = { 8364: 128, 8218: 130, 402: 131, 8222: 132, 8230: 133, 8224: 134, 8225: 135, 710: 136, 8240: 137, 352: 138, 8249: 139, 338: 140, 381: 142, 8216: 145, 8217: 146, 8220: 147, 8221: 148, 8226: 149, 8211: 150, 8212: 151, 732: 152, 8482: 153, 353: 154, 8250: 155, 339: 156, 382: 158, 376: 159 };
  const SEMPLICI = { 'Ł': 'L', 'ł': 'l', 'Đ': 'D', 'đ': 'd', 'ı': 'i', '−': '-', '≤': '<=', '≥': '>=', 'μ': 'µ' };
  const W = 595.28, H = 841.89, M = 40, LARGO = W - 2 * M, FONDO = H - 52;

  /** Testo → byte Windows-1252; ciò che il PDF non può scrivere (es. emoji) viene tolto o semplificato. */
  function byte(v) {
    let s = '';
    for (const c of String(v === null || v === undefined ? '' : v).replace(/\s+/g, ' ').normalize('NFC')) {
      const n = c.codePointAt(0);
      if ((n >= 32 && n < 127) || (n >= 160 && n < 256)) s += c;
      else if (CP[n]) s += String.fromCharCode(CP[n]);
      else if (SEMPLICI[c]) s += SEMPLICI[c];
      else { const base = c.normalize('NFD').charCodeAt(0); if (base >= 32 && base < 127) s += String.fromCharCode(base); else if (/\p{L}|\p{N}/u.test(c)) s += '?'; }
    }
    return s.replace(/ {2,}/g, ' ').trim();
  }
  function largo(s, corpo, grassetto) { const t = LARGHEZZE[grassetto ? 'b' : 'n']; let w = 0; for (let i = 0; i < s.length; i++) w += t[s.charCodeAt(i) - 32] || 556; return w * corpo / 1000; }
  /** Va a capo tra le parole; una parola più larga della colonna viene spezzata. */
  function righe(v, max, corpo, grassetto) {
    const out = []; let r = '';
    byte(v).split(' ').forEach(p => {
      if (r && largo(r + ' ' + p, corpo, grassetto) <= max) { r += ' ' + p; return; }
      if (r) { out.push(r); r = ''; }
      while (largo(p, corpo, grassetto) > max && p.length > 1) { let n = p.length - 1; while (n > 1 && largo(p.slice(0, n), corpo, grassetto) > max) n--; out.push(p.slice(0, n)); p = p.slice(n); }
      r = p;
    });
    if (r || !out.length) out.push(r);
    return out;
  }
  /** Una sola riga: se non ci sta, finisce con i puntini. */
  function corto(v, max, corpo, grassetto) { let s = byte(v); if (largo(s, corpo, grassetto) <= max) return s; while (s && largo(s + '\x85', corpo, grassetto) > max) s = s.slice(0, -1); return s.trim() + '\x85'; }
  function hsl(h, s, l) { s /= 100; l /= 100; const a = s * Math.min(l, 1 - l), f = n => { const k = (n + h / 30) % 12; return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); }; return [f(0), f(8), f(4)]; }
  const hex = x => [1, 3, 5].map(i => parseInt(x.slice(i, i + 2), 16) / 255);
  const ROSSO = hex('#a93a4a'), ROSSO_V = hex('#fbecee'), AMBRA = hex('#855a10'), AMBRA_V = hex('#fcf3df'), VERDE = hex('#2c6e4f'), VERDE_V = hex('#e4f2ea'), BIANCO = [1, 1, 1];
  const TINTE = { farmaco: hsl(205, 42, 52), presidi: hsl(40, 52, 62), alimentari: hsl(258, 34, 68), varie: hsl(160, 26, 56) };
  const N = x => String(Math.round(x * 100) / 100);
  const numero = n => String(Number(n) || 0).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const data = iso => { const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(String(iso || '')); return m ? m[3] + '/' + m[2] + '/' + m[1] : '–'; };

  /** Foglio: coordinate dall'alto a sinistra, in punti. */
  function documento(opz) {
    const o = Object.assign({ h: 205, s: 42 }, opz), pagine = []; let p;
    const C = { forte: hsl(o.h, o.s, 27), medio: hsl(o.h, o.s, 42), velo: hsl(o.h, o.s, 95.5), riga: hsl(o.h, 22, 86), testo: hsl(o.h, 22, 17), tenue: hsl(o.h, 12, 40) };
    const col = (c, op) => c.map(x => x.toFixed(3)).join(' ') + ' ' + op;
    const d = {
      C, y: 0, pagine,
      rett(x, y, w, h, c) { p.push(col(c, 'rg'), `${N(x)} ${N(H - y - h)} ${N(w)} ${N(h)} re f`); },
      tondo(x, y, w, h, r, c) {
        const k = r * 0.448, b = H - y - h, t = H - y, f = (...a) => a.map(N).join(' ');
        p.push(col(c, 'rg'), `${f(x + r, b)} m ${f(x + w - r, b)} l ${f(x + w - k, b, x + w, b + k, x + w, b + r)} c ${f(x + w, t - r)} l ${f(x + w, t - k, x + w - k, t, x + w - r, t)} c ${f(x + r, t)} l ${f(x + k, t, x, t - k, x, t - r)} c ${f(x, b + r)} l ${f(x, b + k, x + k, b, x + r, b)} c f`);
      },
      linea(x1, y1, x2, y2, c, s) { p.push(col(c, 'RG'), `${N(s || 0.6)} w ${N(x1)} ${N(H - y1)} m ${N(x2)} ${N(H - y2)} l S`); },
      /** y è la linea di base; allinea: 's' sinistra, 'd' destra, 'c' centro. Restituisce la larghezza scritta. */
      testo(v, x, y, corpo, c, grassetto, allinea) { return d.testo2(byte(v), x, y, corpo, c, grassetto, allinea); },
      testo2(s, x, y, corpo, c, grassetto, allinea) { // testo già convertito da righe()
        const w = largo(s, corpo, grassetto), x0 = allinea === 'd' ? x - w : allinea === 'c' ? x - w / 2 : x;
        if (s) p.push(`BT /${grassetto ? 'F2' : 'F1'} ${N(corpo)} Tf ${col(c, 'rg')} ${N(x0)} ${N(H - y)} Td (${s.replace(/[\\()]/g, '\\$&')}) Tj ET`);
        return w;
      },
      immagine(x, y, w, h) { p.push(`q ${N(w)} 0 0 ${N(h)} ${N(x)} ${N(H - y - h)} cm /Im1 Do Q`); },
      pagina() {
        p = []; pagine.push(p);
        if (pagine.length > 1) { d.testo(o.titolo, M, 38, 10, C.forte, true); d.testo('Situazione al ' + o.adesso.slice(0, 10), W - M, 38, 9, C.tenue, false, 'd'); d.rett(M, 46, LARGO, 1.6, C.forte); d.y = 62; }
      },
      /** Garantisce lo spazio richiesto; restituisce true se ha cambiato pagina. */
      spazio(h) { if (d.y + h <= FONDO) return false; d.pagina(); return true; },
      chiudi() {
        pagine.forEach((q, i) => { p = q; d.linea(M, H - 38, W - M, H - 38, C.riga); d.testo(o.nome || 'Magazzino', M, H - 25, 8, C.tenue); d.testo(`Pagina ${i + 1} di ${pagine.length}`, W - M, H - 25, 8, C.tenue, false, 'd'); });
        const ogg = [], img = o.logo, t = s => '(' + byte(s).replace(/[\\()]/g, '\\$&') + ')', adesso = o.adesso;
        const font = b => `<</Type/Font/Subtype/Type1/BaseFont/Helvetica${b ? '-Bold' : ''}/Encoding/WinAnsiEncoding/FirstChar 32/LastChar 255/Widths[${LARGHEZZE[b ? 'b' : 'n'].join(' ')}]/FontDescriptor ${b ? 7 : 6} 0 R>>`;
        const descr = b => `<</Type/FontDescriptor/FontName/Helvetica${b ? '-Bold' : ''}/Flags 32/FontBBox[-170 -228 1003 962]/ItalicAngle 0/Ascent 718/Descent -207/CapHeight 718/StemV ${b ? 140 : 88}>>`;
        const primo = img ? 9 : 8;
        ogg[1] = '<</Type/Catalog/Pages 2 0 R/Lang(it-IT)/ViewerPreferences<</DisplayDocTitle true>>>>';
        ogg[2] = `<</Type/Pages/Count ${pagine.length}/Kids[${pagine.map((_, i) => primo + 2 * i + ' 0 R').join(' ')}]>>`;
        ogg[3] = `<</Title${t(o.titolo + ' ' + adesso.slice(0, 10))}/Creator${t(o.nome || 'Magazzino')}/Producer${t(o.nome || 'Magazzino')}/CreationDate(D:${adesso.slice(6, 10)}${adesso.slice(3, 5)}${adesso.slice(0, 2)}${adesso.slice(11, 13)}${adesso.slice(14, 16)}00)>>`;
        ogg[4] = font(false); ogg[5] = font(true); ogg[6] = descr(false); ogg[7] = descr(true);
        if (img) ogg[8] = `<</Type/XObject/Subtype/Image/Width ${img.w}/Height ${img.h}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${img.jpeg.length}>>\nstream\n${img.jpeg}\nendstream`;
        pagine.forEach((q, i) => {
          const s = q.join('\n'), n = primo + 2 * i;
          ogg[n] = `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${W} ${H}]/Resources<</Font<</F1 4 0 R/F2 5 0 R>>${img ? '/XObject<</Im1 8 0 R>>' : ''}>>/Contents ${n + 1} 0 R>>`;
          ogg[n + 1] = `<</Length ${s.length}>>\nstream\n${s}\nendstream`;
        });
        let f = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n'; const pos = [];
        for (let i = 1; i < ogg.length; i++) { pos[i] = f.length; f += `${i} 0 obj\n${ogg[i]}\nendobj\n`; }
        const x = f.length;
        f += `xref\n0 ${ogg.length}\n0000000000 65535 f \n${pos.slice(1).map(n => String(n).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<</Size ${ogg.length}/Root 1 0 R/Info 3 0 R>>\nstartxref\n${x}\n%%EOF\n`;
        const b = new Uint8Array(f.length); for (let i = 0; i < f.length; i++) b[i] = f.charCodeAt(i);
        return b;
      }
    };
    return d;
  }

  function copertina(d, o, sottotitolo, numeri) {
    const { C } = d; d.pagina();
    d.rett(0, 0, W, 104, C.forte); d.rett(0, 104, W, 4, C.medio);
    let x = M;
    if (o.logo) { // riquadro bianco: il logo resta leggibile su ogni colore
      const k = Math.min(110 / o.logo.w, 52 / o.logo.h), w = o.logo.w * k, h = o.logo.h * k;
      d.tondo(M, 22, w + 12, 60, 5, BIANCO); d.immagine(M + 6, 52 - h / 2, w, h); x = M + w + 28;
    }
    d.testo(o.titolo, x, 51, 21, BIANCO, true); d.testo(sottotitolo, x, 70, 10, BIANCO);
    d.testo('Situazione al', W - M, 38, 8.5, BIANCO, false, 'd'); d.testo(o.adesso.slice(0, 10), W - M, 56, 14, BIANCO, true, 'd'); d.testo('ore ' + o.adesso.slice(11, 16), W - M, 70, 8.5, BIANCO, false, 'd');
    const w = LARGO / numeri.length;
    numeri.forEach((n, i) => {
      const nx = M + i * w + (i ? 12 : 0); if (i) d.linea(M + i * w, 130, M + i * w, 168, C.riga, 0.8);
      d.testo(numero(n[1]), nx, 150, 22, n[2] || C.forte, true); d.testo(n[0], nx, 165, 8.5, C.tenue);
    });
    d.y = 192;
  }
  function titoletto(d, v) { d.testo(v, M, d.y + 10, 11.5, d.C.forte, true); d.y += 20; }
  /** colonne: [titolo, x, larghezza, 'd' se a destra] */
  function intestazione(d, colonne) { d.rett(M, d.y, LARGO, 21, d.C.forte); colonne.forEach(c => d.testo(c[0], c[3] ? c[1] + c[2] : c[1], d.y + 14, 8.5, BIANCO, true, c[3])); d.y += 21; }
  function etichetta(d, v, x, y, fondo, colore) { const w = largo(byte(v), 7.5, true) + 12; d.tondo(x, y, w, 12.5, 3, fondo); d.testo(v, x + 6, y + 9, 7.5, colore, true); return w; }
  function firma(d) {
    d.spazio(70); const y = d.y + 52;
    d.testo('Data', M, y + 11, 8.5, d.C.tenue); d.linea(M, y, M + 130, y, d.C.tenue); d.testo('Firma del responsabile', W - M - 210, y + 11, 8.5, d.C.tenue); d.linea(W - M - 210, y, W - M, y, d.C.tenue);
  }
  function avviso(d, v) { d.tondo(M, d.y, LARGO, 54, 5, VERDE_V); d.testo(v, W / 2, d.y + 31, 11, VERDE, true, 'c'); d.y += 64; }

  function giacenze(dati, opz) {
    const o = Object.assign({ titolo: 'Giacenze di magazzino' }, opz), d = documento(o), { C } = d, g = dati.giacenze || [], al = dati.alerts || {}, sc = al.scaduti || [], pr = al.inScadenza || [];
    const chiave = x => [x.codice, x.lotto, x.scadenza].join('\n'), stati = {}, somma = e => e.reduce((t, x) => t + (Number(x.quantita) || 0), 0);
    pr.forEach(x => { stati[chiave(x)] = x.prioritario ? ['USARE PRIMA', AMBRA, BIANCO, AMBRA_V] : ['IN SCADENZA', hex('#f3dfb3'), AMBRA, AMBRA_V]; });
    sc.forEach(x => { stati[chiave(x)] = ['SCADUTO', ROSSO, BIANCO, ROSSO_V]; });
    const gruppi = {}; g.forEach(x => { const t = x.tipo || 'Varie'; (gruppi[t] = gruppi[t] || []).push(x); });
    const cat = Object.keys(gruppi).map(t => ({ nome: t, righe: gruppi[t], pezzi: somma(gruppi[t]), tinta: TINTE[t.toLowerCase()] || TINTE.varie })).sort((a, b) => b.pezzi - a.pezzi), pezzi = somma(g);
    copertina(d, o, 'Situazione completa per categoria e lotto', [['Articoli', new Set(g.map(x => x.codice)).size], ['Lotti', g.length], ['Pezzi totali', pezzi], ['Lotti scaduti', sc.length, sc.length ? ROSSO : VERDE], ['Lotti in scadenza', pr.length, pr.length ? AMBRA : VERDE]]);
    if (!g.length) { avviso(d, 'Il magazzino è vuoto: nessuna giacenza da mostrare.'); firma(d); return d.chiudi(); }

    titoletto(d, 'Pezzi per categoria');
    const utile = LARGO - 2 * (cat.length - 1), minimo = 3, quote = cat.map(c => Math.max(minimo, pezzi ? c.pezzi / pezzi * utile : 0)), tot = quote.reduce((a, b) => a + b, 0); let x = M;
    cat.forEach((c, i) => { const w = quote[i] / tot * utile; d.rett(x, d.y, w, 11, c.tinta); x += w + 2; });
    d.y += 24; x = M;
    cat.forEach(c => {
      const quota = pezzi ? c.pezzi / pezzi * 100 : 0, v = `${numero(c.pezzi)} (${quota > 0 && quota < 1 ? 'meno dell\u20191' : quota > 99 && quota < 100 ? 'oltre 99' : Math.round(quota)}%)`, w = 13 + largo(byte(c.nome), 9) + 4 + largo(byte(v), 9, true) + 20;
      if (x + w > W - M + 20) { x = M; d.y += 14; }
      d.rett(x, d.y, 8, 8, c.tinta); const t = d.testo(c.nome, x + 13, d.y + 7.5, 9, C.testo); d.testo(v, x + 17 + t, d.y + 7.5, 9, C.testo, true); x += w;
    });
    d.y += 28;

    const urgenti = sc.concat(pr), quando = n => n < 0 ? `scaduto da ${-n} ${n === -1 ? 'giorno' : 'giorni'}` : n === 0 ? 'scade oggi' : `scade tra ${n} ${n === 1 ? 'giorno' : 'giorni'}`;
    if (urgenti.length) {
      titoletto(d, 'Da controllare per primi');
      urgenti.slice(0, 6).forEach(u => {
        const s = stati[chiave(u)]; d.rett(M, d.y, LARGO, 19, s[3]); d.rett(M, d.y, 3, 19, s[0] === 'SCADUTO' ? ROSSO : AMBRA);
        etichetta(d, s[0], M + 10, d.y + 3.2, s[1], s[2]);
        d.testo(corto(u.descrizione, 178, 9, true), M + 88, d.y + 12.7, 9, C.testo, true); d.testo(corto(`lotto ${u.lotto || 'N.D.'}`, 92, 9), M + 274, d.y + 12.7, 9, C.testo);
        d.testo(numero(u.quantita) + ' pz', M + 412, d.y + 12.7, 9, C.testo, true, 'd'); d.testo(quando(u.giorniMancanti), W - M - 8, d.y + 12.7, 9, C.testo, false, 'd'); d.y += 21;
      });
      if (urgenti.length > 6) { d.testo(urgenti.length === 7 ? 'Un altro lotto è evidenziato nella tabella.' : `Altri ${urgenti.length - 6} lotti sono evidenziati nella tabella.`, M, d.y + 9, 8.5, C.tenue); d.y += 12; }
      d.y += 14;
    }

    const colonne = [['Codice', M + 8, 74], ['Articolo', M + 88, 172], ['Lotto', M + 268, 76], ['Scadenza', M + 350, 52], ['Stato', M + 408, 62], ['Quantità', M + 458, 49, 'd']];
    d.spazio(100); titoletto(d, 'Elenco completo'); intestazione(d, colonne);
    const fascia = (c, segue) => { d.rett(M, d.y, LARGO, 19, C.velo); d.rett(M, d.y, 3, 19, c.tinta); d.testo(c.nome + (segue ? ' (segue)' : ''), M + 8, d.y + 13, 9.5, C.forte, true); d.testo(numero(c.pezzi), W - M - 8, d.y + 13, 9.5, C.forte, true, 'd'); d.y += 19; };
    cat.forEach(c => {
      if (d.spazio(c === cat[cat.length - 1] && c.righe.length === 1 ? 170 : 75)) intestazione(d, colonne); fascia(c); // il titolo resta con la prima riga
      c.righe.forEach((r, n) => {
        const s = stati[chiave(r)], cod = righe(r.codice, 74, 9, true), art = righe(r.descrizione, 172, 9), nota = r.note ? righe(r.note, 172, 7.5) : [], lot = righe(r.lotto || '–', 76, 9);
        const h = Math.max(cod.length * 11, art.length * 11 + nota.length * 9, lot.length * 11) + 9;
        const ultima = c === cat[cat.length - 1] && n === c.righe.length - 1; // totale e firma non restano mai soli in una pagina
        if (d.spazio(h + (ultima ? 92 : 0))) { intestazione(d, colonne); fascia(c, true); }
        const y = d.y + 13; if (s) d.rett(M, d.y, LARGO, h, s[3]);
        cod.forEach((t, i) => d.testo2(t, M + 8, y + i * 11, 9, C.testo, true)); art.forEach((t, i) => d.testo2(t, M + 88, y + i * 11, 9, C.testo)); nota.forEach((t, i) => d.testo2(t, M + 88, y + art.length * 11 - 1 + i * 9, 7.5, C.tenue)); lot.forEach((t, i) => d.testo2(t, M + 268, y + i * 11, 9, C.testo));
        d.testo(data(r.scadenza), M + 350, y, 9, C.testo);
        if (s) etichetta(d, s[0], M + 402, d.y + 3.6, s[1], s[2]); else d.testo('Regolare', M + 408, y, 8.5, VERDE);
        d.testo(numero(r.quantita), W - M - 8, y, 9.5, C.testo, true, 'd'); d.y += h; d.linea(M, d.y, W - M, d.y, C.riga, 0.5);
      });
    });
    if (d.spazio(24)) intestazione(d, colonne);
    d.rett(M, d.y, LARGO, 22, C.velo); d.linea(M, d.y, W - M, d.y, C.forte, 1.2); d.testo('Totale pezzi in magazzino', M + 8, d.y + 15, 10, C.forte, true); d.testo(numero(pezzi), W - M - 8, d.y + 15, 11, C.forte, true, 'd'); d.y += 22;
    firma(d); return d.chiudi();
  }

  function sottoScorta(dati, opz) {
    const o = Object.assign({ titolo: 'Articoli da reintegrare' }, opz), d = documento(o), { C } = d;
    const lista = ((dati.alerts || {}).sottoScorta || []).map(s => Object.assign({ manca: s.scortaMinima - s.quantitaAttuale, quota: s.scortaMinima ? s.quantitaAttuale / s.scortaMinima : 0 }, s)).sort((a, b) => a.quota - b.quota);
    const esauriti = lista.filter(s => !s.quantitaAttuale).length, totale = lista.reduce((t, s) => t + s.manca, 0);
    copertina(d, o, 'Sotto la scorta minima, dal più urgente', [['Articoli sotto scorta', lista.length, lista.length ? AMBRA : VERDE], ['Senza pezzi utilizzabili', esauriti, esauriti ? ROSSO : VERDE], ['Pezzi da reintegrare', totale]]);
    if (!lista.length) { avviso(d, 'Nessun articolo sotto la scorta minima.'); firma(d); return d.chiudi(); }
    const colonne = [['Codice', M + 8, 72], ['Articolo', M + 86, 140], ['Disponibili su minimo', M + 236, 100], ['Da reintegrare', M + 340, 66, 'd'], ['Lotti utilizzabili', M + 420, 90]];
    intestazione(d, colonne);
    lista.forEach((s, k) => {
      const cod = righe(s.codice, 72, 9, true), art = righe(s.descrizione, 140, 9), lotti = []; (s.lotti || []).forEach(l => { righe(l.lotto || 'N.D.', 88, 8.5).forEach(t => lotti.push([t, 1])); lotti.push([`${numero(l.quantita)} pz, scad. ${data(l.scadenza)}`, 0]); });
      const blocchi = []; for (let i = 0; i < Math.max(1, lotti.length); i += 50) blocchi.push(lotti.slice(i, i + 50)); // moltissimi lotti: continuano nella pagina dopo
      blocchi.forEach((lt, n) => {
        const h = Math.max(n ? 0 : cod.length * 11, n ? 0 : art.length * 11, n ? 0 : 24, lt.length * 10) + 11;
        if (d.spazio(h + (k === lista.length - 1 && n === blocchi.length - 1 ? 92 : 0))) intestazione(d, colonne);
        const y = d.y + 14; if (!s.quantitaAttuale) d.rett(M, d.y, LARGO, h, ROSSO_V);
        if (!n) {
          cod.forEach((t, i) => d.testo2(t, M + 8, y + i * 11, 9, C.testo, true)); art.forEach((t, i) => d.testo2(t, M + 86, y + i * 11, 9, C.testo));
          let x = M + 236; if (s.quantitaAttuale) x += d.testo(numero(s.quantitaAttuale), x, y, 10, C.testo, true); else x += etichetta(d, 'ESAURITO', x, d.y + 4.6, ROSSO, BIANCO);
          d.testo('su ' + numero(s.scortaMinima), x + 4, y, 9, C.testo); d.tondo(M + 236, y + 6, 92, 5, 2.5, C.riga); if (s.quota > 0) d.tondo(M + 236, y + 6, Math.max(5, Math.min(1, s.quota) * 92), 5, 2.5, AMBRA);
          d.testo(numero(s.manca), M + 406, y + 1, 13, ROSSO, true, 'd');
        }
        if (!lt.length) d.testo('Nessuno', M + 420, y, 8.5, C.tenue);
        lt.forEach((t, i) => d.testo2(t[0], M + 420, y + i * 10, t[1] ? 8.5 : 8, t[1] ? C.testo : C.tenue, !!t[1])); d.y += h; d.linea(M, d.y, W - M, d.y, C.riga, 0.5);
      });
    });
    if (d.spazio(24)) intestazione(d, colonne);
    d.rett(M, d.y, LARGO, 22, C.velo); d.linea(M, d.y, W - M, d.y, C.forte, 1.2); d.testo('Totale pezzi da reintegrare', M + 8, d.y + 15, 10, C.forte, true); d.testo(numero(totale), M + 406, d.y + 15, 11, C.forte, true, 'd'); d.y += 22;
    firma(d); return d.chiudi();
  }

  /** Il logo scelto nelle Impostazioni diventa JPEG su fondo bianco, l'unico formato che il PDF accetta così com'è. */
  function logoJpeg(src) {
    return new Promise(ok => {
      if (!src) return ok(null);
      const i = new Image(); i.onerror = () => ok(null);
      i.onload = () => { try {
        const k = Math.min(1, 600 / Math.max(i.naturalWidth, i.naturalHeight)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(i.naturalWidth * k)); c.height = Math.max(1, Math.round(i.naturalHeight * k));
        const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(i, 0, 0, c.width, c.height);
        ok({ w: c.width, h: c.height, jpeg: atob(c.toDataURL('image/jpeg', 0.92).split(',')[1]) });
      } catch (e) { ok(null); } };
      i.src = src;
    });
  }
  /** Crea il report e lo scarica con un nome leggibile. tipo: 'giacenze' oppure 'sottoScorta'. */
  function scarica(tipo, dati) {
    const el = document.documentElement, st = getComputedStyle(el), sera = el.dataset.tema === 'sera', due = n => String(n).padStart(2, '0'), a = new Date();
    const opz = { nome: document.title, h: sera ? 205 : parseFloat(st.getPropertyValue('--h')) || 0, s: sera ? 42 : parseFloat(st.getPropertyValue('--s')) || 42, adesso: `${due(a.getDate())}/${due(a.getMonth() + 1)}/${a.getFullYear()} ${due(a.getHours())}:${due(a.getMinutes())}` };
    const img = document.querySelector('.logo-ente[src]');
    return logoJpeg(img && img.getAttribute('src')).then(logo => {
      opz.logo = logo; const url = URL.createObjectURL(new Blob([API[tipo](dati, opz)], { type: 'application/pdf' })), l = document.createElement('a');
      l.href = url; l.download = `${tipo === 'giacenze' ? 'Giacenze' : 'Da_reintegrare'}_${a.getFullYear()}-${due(a.getMonth() + 1)}-${due(a.getDate())}.pdf`; document.body.append(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
    });
  }
  const API = { giacenze, sottoScorta, scarica };
  if (typeof module !== 'undefined' && module.exports) module.exports = API; else radice.ReportPdf = API;
})(typeof window === 'undefined' ? this : window);
