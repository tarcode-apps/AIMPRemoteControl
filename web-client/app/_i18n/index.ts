import { readSetting } from '@/app/_storage/storage';
import i18n from 'i18next';
import LanguageDetector from 'i18next-browser-languagedetector';
import { initReactI18next } from 'react-i18next';
import { fallbackLanguage, resources } from './resources';

// An explicit choice of the language is a setting, kept where the client's
// settings are.
export const languageSetting = 'language';

const detector = new LanguageDetector();
detector.addDetector({ name: 'setting', lookup: () => readSetting(languageSetting) ?? undefined });

// The language is pinned so that the static export and the first client render
// agree; <DetectLanguage> switches to the browser's language after hydration.
i18n.use(detector)
    .use(initReactI18next)
    .init({
        resources,
        lng: fallbackLanguage,
        fallbackLng: fallbackLanguage,
        supportedLngs: Object.keys(resources),
        nonExplicitSupportedLngs: true,
        initAsync: false,
        interpolation: { escapeValue: false },
        detection: {
            order: ['setting', 'navigator'],
            // Only an explicit choice is a setting; caching what was detected
            // would freeze the language when the browser's changes.
            caches: [],
        },
    });

export default i18n;
