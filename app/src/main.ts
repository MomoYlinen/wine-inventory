import { mount } from 'svelte';
import './styles/tokens.css';
import './styles/base.css';
import './styles/glass.css';
import './styles/motion.css';
import App from './App.svelte';

const app = mount(App, { target: document.getElementById('app')! });

export default app;
