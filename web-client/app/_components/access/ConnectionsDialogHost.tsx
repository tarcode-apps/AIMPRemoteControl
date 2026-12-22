'use client';

import { useSettings } from '@/app/_api/settings';
import { useEffect } from 'react';
import { ConnectionsDialog } from './ConnectionsDialog';
import { connectionsDialog, useConnectionsDialogOpen } from './connectionsDialogState';

// The dialog of the connections, wherever it was opened from, for a session that
// may manage them. Asked for by a session that may not, it is not opened.
export function ConnectionsDialogHost() {
    const open = useConnectionsDialogOpen();
    const manages = useSettings().data?.permissions.manageConnections;
    useEffect(() => {
        if (open && manages === false) connectionsDialog.close();
    }, [open, manages]);
    return open && manages ? <ConnectionsDialog onClose={connectionsDialog.close} /> : null;
}
