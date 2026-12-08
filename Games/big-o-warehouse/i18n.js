// Locale tables for the view. Rules only emit stable message keys; every player-facing string lives
// in i18n/<lang>.json. `GAI18nLoad(lang)` lets the page switch language live without losing the run.
(() => {
  const base = document.currentScript.src;
  const pick = (lang) => (lang === 'zh-CN' ? 'zh-CN' : 'en');
  function load(lang) {
    lang = pick(lang);
    return fetch(new URL(`i18n/${lang}.json`, base))
      .then((response) => {
        if (!response.ok) throw new Error(`Cannot load locale ${lang}: HTTP ${response.status}`);
        return response.json();
      })
      .then((table) => {
        function t(key, vars = {}) {
          if (!Object.hasOwn(table, key)) throw new Error(`Missing ${lang} translation: ${key}`);
          return table[key].replace(/\{(\w+)\}/g, (_, name) => String(vars[name] ?? `{${name}}`));
        }
        t.lang = lang;
        document.documentElement.lang = lang;
        for (const element of document.querySelectorAll('[data-i18n]')) element.textContent = t(element.dataset.i18n);
        for (const element of document.querySelectorAll('[data-i18n-label]')) element.setAttribute('aria-label', t(element.dataset.i18nLabel));
        return t;
      });
  }
  window.GAI18nLoad = load;
  window.GAI18n = load(new URLSearchParams(location.search).get('lang'));
})();
