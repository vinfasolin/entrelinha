import { Router } from 'express';
import { uuidParam } from '../../http/fields.js';
import type { AuthService } from '../auth/auth-service.js';
import type { AddressBook } from './address-book.js';
import { savedAddressSchema } from './address-schema.js';

export function addressRoutes(auth: AuthService, book: AddressBook): Router {
  const router = Router();

  router.get('/addresses', async (req, res) => {
    const user = await auth.requireUser(req);
    res.json({ data: await book.list(user.id) });
  });

  router.post('/addresses', async (req, res) => {
    const user = await auth.requireUser(req);
    res.status(201).json({ data: await book.add(user.id, savedAddressSchema.parse(req.body)) });
  });

  router.put('/addresses/:id', async (req, res) => {
    const user = await auth.requireUser(req);
    const { id } = uuidParam.parse(req.params);
    res.json({ data: await book.update(user.id, id, savedAddressSchema.parse(req.body)) });
  });

  router.post('/addresses/:id/default', async (req, res) => {
    const user = await auth.requireUser(req);
    const { id } = uuidParam.parse(req.params);
    res.json({ data: await book.makeDefault(user.id, id) });
  });

  router.delete('/addresses/:id', async (req, res) => {
    const user = await auth.requireUser(req);
    const { id } = uuidParam.parse(req.params);
    await book.remove(user.id, id);
    res.status(204).end();
  });

  return router;
}
