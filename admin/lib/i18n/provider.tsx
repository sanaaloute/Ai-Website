"use client";

import { useState, useEffect, useMemo, useCallback, useSyncExternalStore } from "react";
import { I18nContext } from "./context";
import { Locale, DEFAULT_LOCALE, isValidLocale, isRTL } from "./config";
import { dictionaries, Dictionary } from "./dictionaries";

const STORAGE_KEY = "ai-website-locale";

function getInitialLocale(): Locale {
  if (typeof window !== "undefined") {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored && isValidLocale(stored)) return stored;
    const browserLang = navigator.language.split("-")[0];
    if (isValidLocale(browserLang)) return browserLang;
  }
  return DEFAULT_LOCALE;
}

function getDictionary(locale: Locale): Dictionary {
  return dictionaries[locale] ?? dictionaries[DEFAULT_LOCALE];
}

// The persisted locale lives in localStorage (client-only). Reading it via
// useSyncExternalStore keeps the server render and the first client render
// identical (default locale), then swaps in the stored locale after mount.
const noopSubscribe = () => () => {};
const getClientMounted = () => true;
const getServerMounted = () => false;
const getServerLocale = (): Locale => DEFAULT_LOCALE;

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const mounted = useSyncExternalStore(noopSubscribe, getClientMounted, getServerMounted);
  const storedLocale = useSyncExternalStore<Locale>(noopSubscribe, getInitialLocale, getServerLocale);
  const [localeOverride, setLocaleOverride] = useState<Locale | null>(null);
  const locale = localeOverride ?? storedLocale;

  const setLocale = useCallback((next: Locale) => {
    setLocaleOverride(next);
    if (typeof window !== "undefined") {
      window.localStorage.setItem(STORAGE_KEY, next);
      document.documentElement.lang = next;
      document.documentElement.dir = isRTL(next) ? "rtl" : "ltr";
    }
  }, []);

  useEffect(() => {
    if (!mounted || typeof window === "undefined") return;
    document.documentElement.lang = locale;
    document.documentElement.dir = isRTL(locale) ? "rtl" : "ltr";
  }, [locale, mounted]);

  const dict = useMemo(() => getDictionary(locale), [locale]);

  const value = useMemo(
    () => ({ locale, dict, setLocale }),
    [locale, dict, setLocale]
  );

  // Prevent hydration mismatch by rendering default locale until mounted
  if (!mounted) {
    return (
      <I18nContext.Provider
        value={{
          locale: DEFAULT_LOCALE,
          dict: getDictionary(DEFAULT_LOCALE),
          setLocale,
        }}
      >
        {children}
      </I18nContext.Provider>
    );
  }

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}
