import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { initFirebase } from './firebase';
import './styles.css';

const root = createRoot(document.getElementById('root')!);
initFirebase()
  .then((fb) => root.render(<StrictMode><App fb={fb} /></StrictMode>))
  .catch((e) => root.render(<div className="center error">{String(e.message ?? e)}</div>));
