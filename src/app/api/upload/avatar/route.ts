import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getAuthUser } from '@/lib/authSession';
import { requireAdminAuth } from '@/lib/adminAuth';
import { getD1EnvVar } from '@/lib/d1Binding';
import { checkRateLimitDistributed } from '@/lib/securityService';
import { detectImageMagicBytes, scanImageBufferForMaliciousPayload } from '@/utils/imageSecurity';

const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
const MAX_BASE64_CHARS = Math.ceil((MAX_AVATAR_BYTES * 4) / 3) + 512;

export async function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}

async function uploadToImgBB(apiKey: string, base64Data: string, safeName: string): Promise<any> {
  const form = new URLSearchParams();
  form.set('key', apiKey.trim());
  form.set('image', base64Data);
  form.set('name', safeName);

  const res = await fetch('https://api.imgbb.com/1/upload', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: form.toString(),
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok) {
    throw new Error(`ImgBB respondió con estado ${res.status}`);
  }
  return res.json();
}

export async function POST(request: NextRequest) {
  try {
    const authUser = await getAuthUser(request);
    if (!authUser) {
      const hasAdminHeader = Boolean(
        request.headers.get('x-admin-key') || request.headers.get('authorization')?.startsWith('Bearer ')
      );
      if (hasAdminHeader) {
        const adminErr = await requireAdminAuth(request, { scope: 'upload_avatar', maxRequests: 60, windowMs: 60000 });
        if (adminErr) return adminErr;
      } else {
        return NextResponse.json(
          { error: 'No autenticado. Inicia sesión para subir tu foto de perfil.' },
          { status: 401 }
        );
      }
    } else {
      const rateLimit = await checkRateLimitDistributed(`upload_avatar_${authUser.id}`, 20, 60000);
      if (!rateLimit.allowed) {
        return NextResponse.json(
          { error: 'Demasiadas solicitudes de subida. Intenta nuevamente en un momento.' },
          { status: 429 }
        );
      }
    }

    const imgbbKey = (getD1EnvVar('IMGBB_API_KEY') || '').trim();
    if (!imgbbKey) {
      return NextResponse.json(
        {
          success: false,
          error: 'El servicio de alojamiento de imágenes no está configurado en el servidor.',
        },
        { status: 503 }
      );
    }

    const contentLength = Number(request.headers.get('content-length') || 0);
    if (contentLength > 8 * 1024 * 1024) {
      return NextResponse.json(
        { error: 'La solicitud excede el límite máximo permitido.' },
        { status: 413 }
      );
    }

    let imageBuffer: Buffer;
    const contentType = request.headers.get('content-type') || '';

    if (contentType.includes('multipart/form-data')) {
      const formData = await request.formData().catch(() => null);
      if (!formData) {
        return NextResponse.json(
          { error: 'Cuerpo multipart invalido.' },
          { status: 400 }
        );
      }
      const rawEntry = formData.get('image');
      if (!(rawEntry instanceof File)) {
        return NextResponse.json(
          { error: 'No se seleccionó ninguna imagen válida.' },
          { status: 400 }
        );
      }
      if (typeof rawEntry.size === 'number' && rawEntry.size > MAX_AVATAR_BYTES) {
        return NextResponse.json(
          { error: 'La imagen excede el límite máximo permitido de 5 MB.' },
          { status: 413 }
        );
      }
      const arrayBuf = await rawEntry.arrayBuffer();
      imageBuffer = Buffer.from(arrayBuf);
    } else {
      const body = await request.json().catch(() => null);
      const base64Image = body && typeof body === 'object' ? (body as any).image : null;
      if (!base64Image || typeof base64Image !== 'string') {
        return NextResponse.json(
          { error: 'No se enviaron datos de imagen válidos.' },
          { status: 400 }
        );
      }
      const trimmedImage = base64Image.trim();
      const dataUriMatch = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/]+={0,2})$/i.exec(trimmedImage);
      const rawBase64Match = !trimmedImage.startsWith('data:') && /^[A-Za-z0-9+/]+={0,2}$/.test(trimmedImage)
        ? trimmedImage
        : null;
      const cleanBase64 = dataUriMatch ? dataUriMatch[2] : rawBase64Match;
      if (!cleanBase64 || cleanBase64.length % 4 !== 0) {
        return NextResponse.json(
          { error: 'Formato base64 de imagen inválido o tipo MIME no permitido.' },
          { status: 400 }
        );
      }
      if (cleanBase64.length > MAX_BASE64_CHARS) {
        return NextResponse.json(
          { error: 'La imagen excede el límite máximo permitido de 5 MB.' },
          { status: 413 }
        );
      }
      imageBuffer = Buffer.from(cleanBase64, 'base64');
    }

    // 1. Validar límite estricto de tamaño (máx 5MB)
    if (imageBuffer.length === 0 || imageBuffer.length > MAX_AVATAR_BYTES) {
      return NextResponse.json(
        { error: 'La imagen excede el límite máximo permitido de 5 MB.' },
        { status: 413 }
      );
    }

    // 2. Inspección estricta de encabezados binarios (Magic Bytes)
    const magic = detectImageMagicBytes(new Uint8Array(imageBuffer));
    if (!magic.valid || !magic.format) {
      return NextResponse.json(
        { error: magic.error || 'El archivo seleccionado no es una imagen válida.' },
        { status: 400 }
      );
    }

    // 3. Escaneo de scripts maliciosos en metadatos y comentarios
    const securityCheck = scanImageBufferForMaliciousPayload(new Uint8Array(imageBuffer));
    if (!securityCheck.safe) {
      return NextResponse.json(
        { error: securityCheck.reason || 'El archivo contiene metadatos no permitidos.' },
        { status: 400 }
      );
    }

    // 4. Generar nombre de archivo aleatorio y seguro
    const safeName = `avatar_${Date.now()}_${crypto.randomBytes(8).toString('hex')}`;
    const base64Payload = imageBuffer.toString('base64');

    // 5. Transmitir a ImgBB
    const imgbbResult = await uploadToImgBB(imgbbKey, base64Payload, safeName);

    if (!imgbbResult.success || !imgbbResult.data?.url) {
      return NextResponse.json(
        {
          success: false,
          error: 'No se pudo guardar la foto de perfil. Intenta nuevamente.',
        },
        { status: 502 }
      );
    }

    return NextResponse.json({
      success: true,
      url: imgbbResult.data.url,
      displayUrl: imgbbResult.data.display_url,
      thumbUrl: imgbbResult.data.thumb?.url || imgbbResult.data.url,
    });
  } catch (err) {
    console.error('[upload/avatar POST] Error:', err);
    return NextResponse.json(
      { error: 'Error al procesar la imagen de perfil.' },
      { status: 500 }
    );
  }
}
