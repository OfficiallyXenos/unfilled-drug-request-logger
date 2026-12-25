import { type NextFunction, type Request, type Response } from 'express';
import { type DecodedIdToken } from 'firebase-admin/auth';
import { adminAuth } from '../lib/firebase-admin.ts';
import { getOrCreateUser } from '../db/repositories.ts';

export interface DbUser {
  id: number;
  uid: string;
  email: string;
  displayName: string | null;
  role: string;
}

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
  dbUser?: DbUser;
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.split('Bearer ')[1];
    try {
      const decodedToken = await adminAuth.verifyIdToken(token);
      req.user = decodedToken;
      const dbUser = await getOrCreateUser(
        decodedToken.uid,
        decodedToken.email ?? `${decodedToken.uid}@unknown.local`,
        typeof decodedToken.name === 'string' ? decodedToken.name : null
      );
      req.dbUser = dbUser;
      return next();
    } catch (error) {
      console.error('Error verifying Firebase ID token:', error);
      return res.status(401).json({ error: 'Unauthorized: Invalid token' });
    }
  }

  const rawTerminal =
    typeof req.headers['x-terminal-id'] === 'string'
      ? req.headers['x-terminal-id'].trim()
      : '';
  const terminalUid = /^[a-zA-Z0-9_-]{8,80}$/.test(rawTerminal)
    ? rawTerminal
    : 'branch-terminal-shared';

  req.user = { uid: terminalUid } as DecodedIdToken;
  req.dbUser = {
    id: 0,
    uid: terminalUid,
    email: 'terminal@minarets.local',
    displayName: 'Branch Terminal',
    role: 'admin',
  };
  next();
};

export const requireAdmin = (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  if (!req.dbUser || req.dbUser.role !== 'admin') {
    return res.status(403).json({ error: 'Forbidden: Admin access required' });
  }
  next();
};
