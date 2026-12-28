import { useMutation, useQuery } from '@tanstack/react-query';
import { basePath, request, responseError } from './helpers/request';
import { transport, type PickSource } from './helpers/transport';
import type {
    AddItemsRequest,
    FileFormats,
    FilesSort,
    FileType,
    FolderListing,
    UploadFile,
    UploadTarget,
} from './types';

export const fileKeys = {
    all: ['files'] as const,
    folder: (path: string, types: readonly FileType[], sort: FilesSort) =>
        ['files', path, types.join(','), sort.by, sort.descending] as const,
    formats: ['formats'] as const,
};

// The roots with an empty `path`.
export function useFolder(path: string, types: readonly FileType[], sort: FilesSort) {
    const query = new URLSearchParams({
        path,
        types: types.map(type => (type === 'playlist' ? 'playlists' : type)).join(','),
        sort: sort.by,
        descending: String(sort.descending),
    });
    return useQuery({
        queryKey: fileKeys.folder(path, types, sort),
        queryFn: ({ signal }) => request<FolderListing>('GET', `/files?${query}`, { signal }),
        // A folder changes behind the client's back; it is read again when shown.
        staleTime: 0,
    });
}

export function useFormats() {
    return useQuery({
        queryKey: fileKeys.formats,
        queryFn: ({ signal }) => request<FileFormats>('GET', '/formats', { signal }),
    });
}

// Adds files, folders, playlist files and URLs to a playlist; the player reports
// the new content through its events.
export function useAddItems() {
    return useMutation({
        mutationFn: ({ playlistId, ...body }: AddItemsRequest) =>
            request<unknown>('POST', `/playlists/${encodeURIComponent(playlistId)}/items`, { body }),
    });
}

function uploadUrl(target: UploadTarget) {
    if (target.playlistId === null) return `${basePath}/playlists/upload`;
    const { placement } = target;
    const query = new URLSearchParams({ placement: placement.kind });
    if (placement.kind === 'at') query.set('index', String(placement.index));
    return `${basePath}/playlists/${encodeURIComponent(target.playlistId)}/upload?${query}`;
}

// Where the transport has the user pick the files and sends them itself, keeping
// their queue (FilePicker). Resolves to how many go.
export async function uploadPicked(target: UploadTarget, formats: string[], source: PickSource): Promise<number> {
    const { picker } = await transport;
    if (!picker) throw new Error('The transport has no files picked');
    return picker.pick(uploadUrl(target), target.playlistId, formats, source);
}

// Sends the files in one request, which the player takes whole or not at all;
// `onProgress` gets the bytes sent so far. Resolves to the playlist they went to.
export async function uploadFiles(
    target: UploadTarget,
    files: UploadFile[],
    onProgress: (sent: number) => void,
    signal: AbortSignal,
): Promise<string> {
    const { sendFiles } = await transport;
    if (!sendFiles) throw new Error('The transport sends no files of the page');
    const { status, contentType, text } = await sendFiles(uploadUrl(target), files, onProgress, signal);
    if (status < 200 || status >= 300) throw responseError(status, contentType, text);
    return target.playlistId ?? (JSON.parse(text) as { id: string }).id;
}
