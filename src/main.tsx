import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';
import './os/themes.css';

document.documentElement.dataset.theme = localStorage.getItem('artha-theme') === 'light' ? 'light' : 'dark';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
