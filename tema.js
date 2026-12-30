/** TEMA.JS - Colori scelti dall'utente, ricordati su questo dispositivo. Va caricato prima della pagina, per non farla lampeggiare. */
(function () {
  'use strict';
  const radice = document.documentElement, CHIAVE = 'mc_tema';
  let scelta = { tema: 'azzurro', tonalita: 180 };
  try { scelta = Object.assign(scelta, JSON.parse(localStorage.getItem(CHIAVE))); } catch (e) {}

  function applica() {
    radice.dataset.tema = scelta.tema;
    if (scelta.tema === 'mio') radice.style.setProperty('--h', Number(scelta.tonalita) || 0);
    else radice.style.removeProperty('--h');
    document.querySelectorAll('.tema-btn').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.tema === scelta.tema)));
  }
  function cambia(nuova) {
    Object.assign(scelta, nuova); applica();
    try { localStorage.setItem(CHIAVE, JSON.stringify(scelta)); } catch (e) {}
  }
  applica();
  document.addEventListener('DOMContentLoaded', () => {
    applica();
    document.querySelectorAll('.tema-btn').forEach(b => b.addEventListener('click', () => cambia({ tema: b.dataset.tema })));
    const cursore = document.getElementById('temaTonalita');
    cursore.value = scelta.tonalita;
    cursore.addEventListener('input', () => cambia({ tonalita: Number(cursore.value) }));
  });
})();
