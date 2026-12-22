'use client';

import { accessRequest, useAccessRequest } from '@/app/_api/accessRequest';
import { useAccessState } from '@/app/_api/helpers/transport';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Dialog } from '../dialogs';
import { useToast } from '../toast';
import { useAccessRequestView } from './useAccessRequestView';

// The request for access of a page the player answers as it is: one that asks for
// a session of its own, to be given more than everyone has. Open for as long as
// there is a request, a reloaded page included.
export function AccessRequestDialog() {
    const { t } = useTranslation();
    const toast = useToast();
    const step = useAccessRequest().step;
    // Unknown until the transport is.
    const session = useAccessState()?.session;
    // Let in while the dialog waited: it is gone, and this says why. A session that comes otherwise, as when the
    // player is back at an address another one had, is no answer to a request.
    const hadSession = useRef(session);
    const waited = useRef(false);
    useEffect(() => {
        if (session && hadSession.current === false && waited.current) toast.show(t('access.allowed'));
        hadSession.current = session;
        waited.current = step === 'waiting';
    }, [session, step, toast, t]);
    return step === 'idle' ? null : <OpenAccessRequestDialog />;
}

function OpenAccessRequestDialog() {
    const { t } = useTranslation();
    const { body, actions, submit } = useAccessRequestView(t('access.more'), 'dialog');
    return (
        <Dialog
            open
            compact
            title={t('access.title')}
            onClose={accessRequest.cancel}
            onSubmit={submit}
            actions={actions}
        >
            {body}
        </Dialog>
    );
}
