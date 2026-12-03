import { NextRequest, NextResponse } from 'next/server';
import { getAuthUser } from '@/lib/authSession';
import { userDb } from '@/lib/userDb';

export async function POST(request: NextRequest) {
  try {
    const authUser = await getAuthUser(request);
    if (authUser?.id) {
      await userDb.incrementUserTokenVersion(authUser.id);
    }
  } catch (err) {
    console.warn('[auth/logout] Could not increment token_version:', err);
  }

  const response = NextResponse.json({ success: true, message: 'Sesion cerrada exitosamente.' });
  response.cookies.delete('afinapp_session');
  return response;
}
