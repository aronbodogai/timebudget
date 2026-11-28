import type { Language } from '../game';
import en from './en.json';
import hu from './hu.json';
import ko from './ko.json';

type Catalog = typeof en;
type Exact<T, Expected> = {
  [K in keyof T]: K extends keyof Expected
    ? T[K] extends string
      ? string
      : Exact<T[K], Expected[K]>
    : never
};
const hungarian: Catalog & Exact<typeof hu, Catalog> = hu;
const korean: Catalog & Exact<typeof ko, Catalog> = ko;
const catalogs: Record<Language, Catalog> = { en, hu: hungarian, ko: korean };
type RootKey = { [K in keyof Catalog]: Catalog[K] extends string ? K : never }[keyof Catalog];
type NestedKey = `errors.${keyof Catalog['errors']}` | `ex.${keyof Catalog['ex']}`;
export type TextKey = RootKey | NestedKey;
export type Translate = (key: TextKey, params?: Record<string, string | number>) => string;

export function translator(language: Language): Translate {
  const catalog = catalogs[language];
  return (key, params = {}) => {
    const message = key.startsWith('errors.')
      ? catalog.errors[key.slice(7) as keyof Catalog['errors']]
      : key.startsWith('ex.')
        ? catalog.ex[key.slice(3) as keyof Catalog['ex']]
        : catalog[key as RootKey];
    return message.replace(/\{(\w+)\}/g, (placeholder, name: string) => {
      const value = params[name];
      return typeof value === 'number' ? new Intl.NumberFormat(language).format(value) : value ?? placeholder;
    });
  };
}

export const captions = ['ex.s1', 'ex.s2', 'ex.s3', 'ex.s4', 'ex.s5', 'ex.s6', 'ex.s7', 'ex.s8', 'ex.s9', 'ex.s10'] as const;
export const languageNames: Record<Language, string> = { en: 'English', hu: 'Magyar', ko: '한국어' };
