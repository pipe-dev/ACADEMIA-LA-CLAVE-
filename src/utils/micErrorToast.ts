import { toast } from '../hooks/use-toast';
import { audioService } from './audioService';

/** Explica al alumno por qué no arrancó el micrófono. Si él mismo canceló o salió, no avisa. */
export function notifyMicError(): void {
  const error = audioService.lastMicError;
  if (error === 'cancelled') return;
  toast({
    variant: 'destructive',
    title: error === 'denied' ? 'Permiso de micrófono denegado' : 'No se pudo activar el micrófono',
    description:
      error === 'denied'
        ? 'Permite el micrófono para esta app en los ajustes de tu navegador o teléfono e inténtalo de nuevo.'
        : error === 'device_busy'
        ? 'Otra aplicación lo está usando. Ciérrala e inténtalo de nuevo.'
        : error === 'unsupported'
        ? 'No se detectó ningún micrófono en este dispositivo.'
        : 'Inténtalo de nuevo en unos segundos.',
  });
}
