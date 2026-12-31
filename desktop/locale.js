(function(root) {
  'use strict';
  const translations = typeof module === 'undefined' ? (root.desktopTranslations || {}) : {ru: require('./locales/ru.js'), pl: require('./locales/pl.js')};
  function desktopLocale(language) {
    const requested = String(language).split('-')[0];
    const code = Object.hasOwn(translations, requested) ? requested : 'en';
    const messages = translations[code] || {};
    return {code, t: english => Object.hasOwn(messages, english) ? messages[english] : english};
  }
  if (typeof module !== 'undefined') module.exports = desktopLocale;
  else root.desktopLocale = desktopLocale;
})(globalThis);
