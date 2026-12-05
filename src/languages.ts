// The study languages the extension supports, by code.
import { zh } from './engine';
import { vi } from './vi';
import type { LangCode, Language } from './lang';

export const LANGUAGES: Record<LangCode, Language> = { zh, vi };
