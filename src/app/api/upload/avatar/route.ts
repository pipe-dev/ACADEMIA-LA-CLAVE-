import { NextRequest, NextResponse } from 'next/server';
import { getAuthUser } from '@/lib/authSession';
import { verifyAdminRequest } from '@/lib/adminAuth';
import { getD1EnvVar } from '@/lib/d1Binding';
import { checkRateLimitDistributed, getClientIp } from '@/lib/securityService';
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
    const isAdmin = verifyAdminRequest(request);
    if (!authUser && !isAdmin) {
      return NextResponse.json(
        { error: 'No autenticado. Inicia sesión para subir tu foto de perfil.' },
        { status: 401 }
      );
    }

    const clientIp = getClientIp(request.headers);
    const rateKey = authUser ? `upload_avatar_${authUser.id}` : `upload_avatar_ip_${clientIp}`;
    const rateLimit = await checkRateLimitDistributed(rateKey, 20, 60000);
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: 'Demasiadas solicitudes de subida. Intenta nuevamente en un momento.' },
        { status: 429 }
      );
    }

    const imgbbKey = (getD1EnvVar('IMGBB_API_KEY') || process.env.IMGBB_API_KEY || '').trim();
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
      const formData = await request.formData();
      const file = formData.get('image') as File | null;
      if (!file) {
        return NextResponse.json(
          { error: 'No se seleccionó ninguna imagen.' },
          { status: 400 }
        );
      }
      if (typeof file.size === 'number' && file.size > MAX_AVATAR_BYTES) {
        return NextResponse.json(
          { error: 'La imagen excede el límite máximo permitido de 5 MB.' },
          { status: 413 }
        );
      }
      const arrayBuf = await file.arrayBuffer();
      imageBuffer = Buffer.from(arrayBuf);
    } else {
      const body = await request.json().catch(() => ({}));
      const base64Image = body.image;
      if (!base64Image || typeof base64Image !== 'string') {
        return NextResponse.json(
          { error: 'No se enviaron datos de imagen válidos.' },
          { status: 400 }
        );
      }
      const cleanBase64 = base64Image.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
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
    const safeName = `avatar_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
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
  } catch {
    return NextResponse.json(
      { error: 'Error al procesar la imagen de perfil.' },
      { status: 500 }
    );
  }
}
