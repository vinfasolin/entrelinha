import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';

/** Erro previsto pela aplicação, seguro para ser exibido ao cliente. */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export const notFound = (what: string) => new AppError(404, 'not_found', `${what} não encontrado.`);

export const routeNotFound: RequestHandler = () => {
  throw new AppError(404, 'route_not_found', 'Rota não encontrada.');
};

export const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
  if (error instanceof ZodError) {
    res.status(422).json({
      error: {
        code: 'validation_error',
        message: 'Confira os campos informados.',
        fields: error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      },
    });
    return;
  }
  if (error instanceof AppError) {
    res.status(error.status).json({ error: { code: error.code, message: error.message } });
    return;
  }
  // Erros do express.json (JSON malformado, corpo grande demais).
  if (error?.type === 'entity.parse.failed' || error?.type === 'entity.too.large') {
    res.status(error.status).json({ error: { code: 'invalid_body', message: 'Corpo da requisição inválido.' } });
    return;
  }
  req.log.error({ err: error }, 'erro inesperado');
  res.status(500).json({ error: { code: 'internal_error', message: 'Erro interno. Tente novamente.' } });
};
