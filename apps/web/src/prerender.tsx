import { renderToString } from 'react-dom/server';
import { StaticRouter } from 'react-router';
import { App } from './App';

/** A página como ela é antes de as peças chegarem: aparece sem esperar o JavaScript, que depois assume. */
export const prerender = (path: string) => renderToString(<StaticRouter location={path}><App /></StaticRouter>);
