import { createRoot } from 'react-dom/client';
import { App } from './app';
import './style.css';
import './screens.css';
import './views.css';

createRoot(document.getElementById('root')!).render(<App />);
