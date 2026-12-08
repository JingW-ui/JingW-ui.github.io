// Locale boot and live switch. Rules only emit stable keys; every visible string comes from here.
(() => {
  const params = new URLSearchParams(location.search);
  const pick = (lang) => (lang === 'zh-CN' ? 'zh-CN' : 'en');
  let lang = pick(params.get('lang'));
  let requested = lang;
  let latestRequest = 0;
  let table = {};
  const base = document.currentScript.src;
  async function load(code) {
    const response = await fetch(new URL(`i18n/${code}.json`, base));
    if (!response.ok) throw new Error(`Cannot load locale ${code}: HTTP ${response.status}`);
    return response.json();
  }
  function t(key, vars = {}) {
    if (!Object.hasOwn(table, key)) throw new Error(`Missing ${lang} translation: ${key}`);
    return table[key].replace(/\{(\w+)\}/g, (_, name) => String(vars[name] ?? `{${name}}`));
  }
  function apply() {
    document.documentElement.lang = lang;
    for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
    for (const el of document.querySelectorAll('[data-i18n-label]')) el.setAttribute('aria-label', t(el.dataset.i18nLabel));
    document.title = t('doc.title');
  }
  window.GALocale = {
    get lang() { return lang; },
    toggle() { return this.set(requested === 'zh-CN' ? 'en' : 'zh-CN'); },
    async set(code) {
      const next = pick(code);
      requested = next;
      const request = ++latestRequest;
      let translations;
      try {
        translations = await load(next);
      } catch (error) {
        if (request === latestRequest) {
          requested = lang;
          console.warn(error);
        }
        return false;
      }
      if (request !== latestRequest) return false;
      lang = next;
      table = translations;
      const url = new URL(location.href);
      url.searchParams.set('lang', lang);
      history.replaceState(null, '', url);
      apply();
      return true;
    },
  };
  window.GAI18n = load(lang)
    .then((json) => { table = json; apply(); return t; });
})();
