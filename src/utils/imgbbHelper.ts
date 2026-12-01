// Helper para carga de avatares a ImgBB con sanitizacion binaria y fallback local
import { sanitizeImageInBrowser } from './imageSecurity';

export interface ImgBBUploadResponse {
  success: boolean;
  url: string;
  isRemote: boolean;
  error?: string;
}

export async function uploadAvatarToImgBB(file: File | string): Promise<ImgBBUploadResponse> {
  let processedFile: File | string = file;
  let fallbackDataUrl = '';

  // 1. Sanitizar en el navegador: decodifica píxeles en Canvas para neutralizar scripts o metadatos inyectados
  if (typeof file !== 'string') {
    if (typeof window === 'undefined') {
      return {
        success: false,
        url: '',
        isRemote: false,
        error: 'No se puede procesar la imagen fuera del navegador.',
      };
    }
    try {
      const sanitized = await sanitizeImageInBrowser(file);
      processedFile = sanitized.file;
      fallbackDataUrl = sanitized.dataUrl;
    } catch (e: unknown) {
      const errMsg = e instanceof Error ? e.message : 'Imagen no válida o corrupta.';
      console.warn('[Avatar Security] Rechazada por fallo en sanitización:', errMsg);
      return {
        success: false,
        url: '',
        isRemote: false,
        error: errMsg,
      };
    }
  } else {
    const trimmed = file.trim();
    if (!/^data:image\/(png|jpeg|jpg|webp);base64,/i.test(trimmed)) {
      return {
        success: false,
        url: '',
        isRemote: false,
        error: 'Formato de imagen base64 no permitido.',
      };
    }
    processedFile = trimmed;
    fallbackDataUrl = trimmed;
  }

  // 2. Transmitir únicamente la imagen ya sanitizada al endpoint del backend
  try {
    let response: Response;

    if (typeof processedFile === 'string') {
      response = await fetch('/api/upload/avatar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: processedFile }),
      });
    } else {
      const formData = new FormData();
      formData.append('image', processedFile);
      response = await fetch('/api/upload/avatar', {
        method: 'POST',
        body: formData,
      });
    }

    if (response.ok) {
      const result = await response.json();
      if (result.success && result.url) {
        return {
          success: true,
          url: result.url,
          isRemote: true,
        };
      }
    }
  } catch {
    console.warn('[Avatar] Subida remota no disponible en este momento, usando respaldo local sanitizado.');
  }

  // 3. Fallback local seguro exclusivamente con el dataUrl ya re-codificado
  if (fallbackDataUrl) {
    return {
      success: true,
      url: fallbackDataUrl,
      isRemote: false,
    };
  }

  return {
    success: false,
    url: '',
    isRemote: false,
    error: 'No se pudo procesar ni subir la imagen.',
  };
}

export function getVocalAvatarUrl(type: string): string {
  const map: Record<string, string> = {
    soprano: '/avatars/avatar-soprano.svg',
    tenor: '/avatars/avatar-tenor.svg',
    mezzosoprano: '/avatars/avatar-mezzosoprano.svg',
    baritono: '/avatars/avatar-baritono.svg',
    contralto: '/avatars/avatar-contralto.svg',
    bajo: '/avatars/avatar-bajo.svg',
    armonia: '/avatars/avatar-armonia.svg',
    acustico: '/avatars/avatar-acustico.svg',
  };
  return map[type.toLowerCase()] || map.soprano;
}
