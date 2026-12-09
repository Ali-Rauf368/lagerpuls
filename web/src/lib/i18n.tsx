import { createContext, useContext, useState, type ReactNode } from 'react';

type Lang = 'de' | 'en';
const dict = {
  dashboard: ['Übersicht', 'Dashboard'], inventory: ['Bestand', 'Inventory'], products: ['Artikel', 'Products'], movements: ['Buchungen', 'Movements'],
  purchase: ['Bestellungen', 'Purchase orders'], sales: ['Aufträge', 'Sales orders'], suppliers: ['Lieferanten', 'Suppliers'], warehouses: ['Lager & Plätze', 'Warehouses'],
  inbound: ['NiFi-Eingang', 'NiFi inbound'], audit: ['Protokoll', 'Audit log'], users: ['Benutzer', 'Users'], privacy: ['Datenschutz', 'Privacy'],
  signOut: ['Abmelden', 'Sign out'], allWarehouses: ['Alle Lager', 'All warehouses'], live: ['Live', 'Live'], offline: ['Offline', 'Offline'],
  search: ['Suchen…', 'Search…'], save: ['Speichern', 'Save'], cancel: ['Abbrechen', 'Cancel'], new: ['Neu', 'New'],
  units: ['Einheiten', 'Units'], stockValue: ['Lagerwert', 'Stock value'], lowStock: ['Unter Meldebestand', 'Below reorder point'], openSales: ['Offene Aufträge', 'Open sales orders'],
  openPurchases: ['Offene Bestellungen', 'Open purchase orders'], movementsToday: ['Buchungen heute', 'Movements today'], expiring: ['Läuft in 30 Tagen ab', 'Expiring in 30 days'],
  shippedToday: ['Heute versendet', 'Shipped today'], throughput: ['Durchsatz (14 Tage)', 'Throughput (14 days)'], liveFeed: ['Live-Buchungen', 'Live movements'],
  sensors: ['Kühllager-Sensoren', 'Cold-store sensors'], utilization: ['Auslastung', 'Utilization'], topMovers: ['Schnelldreher (30 Tage)', 'Top movers (30 days)'], reorder: ['Nachbestellen', 'Reorder'],
} satisfies Record<string, [string, string]>;
export type Key = keyof typeof dict;

const Ctx = createContext<{ lang: Lang; setLang: (l: Lang) => void; t: (k: Key) => string }>({ lang: 'de', setLang: () => {}, t: (k) => dict[k][0] });

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => (localStorage.getItem('lagerpuls.lang') as Lang) || (navigator.language.startsWith('de') ? 'de' : 'en'));
  const setLang = (l: Lang) => { localStorage.setItem('lagerpuls.lang', l); document.documentElement.lang = l; setLangState(l); };
  return <Ctx.Provider value={{ lang, setLang, t: (k) => dict[k][lang === 'de' ? 0 : 1] }}>{children}</Ctx.Provider>;
}
export const useI18n = () => useContext(Ctx);
