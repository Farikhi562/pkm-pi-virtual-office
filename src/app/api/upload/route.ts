// Issues short-lived, signed client-upload tokens so large files go straight from the browser to private Blob storage
// (the serverless function never receives the file body). The file is validated again on the server after upload.
import { NextResponse } from 'next/server';
import { handleUpload, type HandleUploadBody } from '@vercel/blob/client';
import { currentMember } from '@/lib/auth';
import { can } from '@/lib/rbac';
import { LARGE_EXT, MIME, largeUploadBytes } from '@/lib/files';

export async function POST(request: Request) {
  const body = (await request.json()) as HandleUploadBody;
  try {
    const json = await handleUpload({
      body, request,
      onBeforeGenerateToken: async (pathname) => {
        const me = await currentMember();
        if (!me || !can({ id: me.id, role: me.role, division: me.division }, 'upload')) throw new Error('Not allowed to upload.');
        const m = /^files\/[0-9a-f-]{36}\.([a-z0-9]{2,5})$/.exec(pathname);
        if (!m || !LARGE_EXT.includes(m[1] as any)) throw new Error('File type not allowed.');
        return {
          allowedContentTypes: [...new Set(LARGE_EXT.map((e) => MIME[e]).concat(['application/octet-stream', 'text/plain', 'application/zip', 'application/x-zip-compressed', 'image/jpg']))],
          maximumSizeInBytes: largeUploadBytes(), addRandomSuffix: false, allowOverwrite: false,
          validUntil: Date.now() + 15 * 60_000,
          tokenPayload: JSON.stringify({ memberId: me.id }),
        };
      },
    });
    return NextResponse.json(json);
  } catch (e: any) {
    return NextResponse.json({ error: e?.message ?? 'Upload refused' }, { status: 400 });
  }
}
