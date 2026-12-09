'use client';

import { readSetting, subscribeStorage } from '@/app/_storage/storage';
import { useEffect } from 'react';
import i18n, { languageSetting } from './';

export function DetectLanguage() {
    useEffect(() => {
        const apply = (language: string) => {
            document.documentElement.lang = language;
        };
        i18n.changeLanguage().then(() => apply(i18n.resolvedLanguage ?? i18n.language));
        i18n.on('languageChanged', apply);
        // The app tells the settings after the page has loaded.
        let chosen = readSetting(languageSetting);
        const stop = subscribeStorage(() => {
            const setting = readSetting(languageSetting);
            if (setting === chosen) return;
            chosen = setting;
            void i18n.changeLanguage();
        });
        return () => {
            stop();
            i18n.off('languageChanged', apply);
        };
    }, []);
    return null;
}
