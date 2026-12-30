import { renderToString } from 'react-dom/server';
import { StaticRouter } from 'react-router';
import { App } from './App';

/** A vitrine como ela é antes de as peças chegarem: aparece sem esperar o JavaScript, que depois assume. */
export const prerender = () => renderToString(<StaticRouter location="/"><App /></StaticRouter>);
