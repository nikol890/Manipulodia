import React from 'react';
import ReactDOM from 'react-dom/client';
import PlayPage from './pages/PlayPage.tsx';
import UcitelPage from './pages/UcitelPage.tsx';
import VerejnostPage from './pages/VerejnostPage.tsx';
import PostavaPage from './pages/PostavaPage.tsx';
import WelcomePage from './pages/WelcomePage.tsx';
import ZaciPage from './pages/ZaciPage.tsx';
import NavodPage from './pages/NavodPage.tsx';
import GamemodePage from './pages/GamemodePage.tsx';
import KonecPage from './pages/KonecPage.tsx';
import UcitelPrehledPage from './pages/UcitelPrehledPage.tsx';
import DialogPage from './pages/DialogPage.tsx';
import InstagramPage from './pages/InstagramPage.tsx';
import AppPage from './apps/AppPage.tsx';
import SnapchatPage from './pages/SnapchatPage.tsx';
import LinkPage from './pages/LinkPage.tsx';
import { isHacked, clearHacked } from './lib/hack.ts';
import { playerCharacter } from './apps/player.ts';
import { APP_IDS, type AppId } from './apps/appIds.ts';
import { storeNickFromUrl } from './lib/session.ts';
import { routePath, withBase } from './lib/basePath.ts';
import { startHeartbeat } from './ai/progress.ts';
import { startViewportHeightTracking } from './lib/viewportHeight.ts';

storeNickFromUrl();
startHeartbeat();
startViewportHeightTracking();
const root = ReactDOM.createRoot(document.getElementById('root')!);
const path = routePath();

// Starting the game over from the menus (welcome, role and avatar pages) gives a fresh, working PC again.
if (['/', '/welcome', '/zaci', '/zaci/postava', '/verejnost', '/verejnost/postava', '/ucitel'].includes(path)) clearHacked();

// A hacked PC (fake prize link) has no working apps: every app page sends the player back to the locked computer.
const isPcApp = APP_IDS.includes(path.slice(1) as AppId) || path === '/instagram';
if (isPcApp && isHacked())
{
    window.location.replace(withBase(`/play?postava=${playerCharacter().id}&pc=1`));
}
else
if (path === '/play')
{
    // No StrictMode here: it double-invokes the mount effect in dev, which
    // destroys and recreates the Phaser game and leaves keyboard input dead.
    root.render(<PlayPage />);
}
else if (APP_IDS.includes(path.slice(1) as AppId))
{
    root.render(<AppPage app={path.slice(1) as AppId} />);
}
else if (path === '/odkaz')
{
    root.render(<LinkPage />);
}
else if (path === '/snapchat')
{
    root.render(<SnapchatPage />);
}
else if (path === '/instagram')
{
    root.render(<InstagramPage />);
}
else if (path === '/dialog')
{
    root.render(<DialogPage />);
}
else if (path === '/konec')
{
    root.render(<KonecPage />);
}
else if (path === '/gamemode')
{
    root.render(<GamemodePage />);
}
else if (path === '/navod')
{
    root.render(<NavodPage />);
}
else if (path === '/zaci/postava')
{
    root.render(<PostavaPage />);
}
else if (path === '/zaci')
{
    root.render(<ZaciPage />);
}
else if (path === '/verejnost/postava')
{
    root.render(<PostavaPage />);
}
else if (path === '/verejnost')
{
    root.render(<VerejnostPage />);
}
else if (path === '/ucitel/prehled')
{
    root.render(<UcitelPrehledPage />);
}
else if (path === '/ucitel')
{
    root.render(<UcitelPage />);
}
else
{
    // '/', '/welcome' and any unknown path land on the welcome page.
    root.render(<WelcomePage />);
}
