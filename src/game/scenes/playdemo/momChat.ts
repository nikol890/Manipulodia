import { Scene } from 'phaser';
import { markMini, reportTask } from '../progressBridge';
import momSittingUrl from '/src/sprites/characters/mamka-sedi.png';
import momIconUrl from '/src/sprites/characters/mamka-ikona.png';

// Eliška's mum sits on the cushions of the tree house with a coffee. When the player comes close she talks to them:
// strudel, hiding a cat in the "cat house", then a warning about the "Eliška" account messaging the player on
// Instagram, each dismissed with a "Další" button rather than a typed reply.
export const MOM_TEXTURE = 'mamka-sedi';
export const MOM_TEXTURE_URL = momSittingUrl;

// Two frames (eyes open / blinking), drawn pre-scaled 3x so they show at 1:1.
export const MOM_FRAME = 138;

// Where she sits, in pixels of the tree house picture (on the cream cushion).
const MOM_IMAGE_X = 428;
const MOM_FEET_IMAGE_Y = 530;
// Where the mug is, relative to the sprite's bottom centre (for the steam).
const MUG_OFFSET = { x: 0, y: -56 };
const SPEAKER = 'Mamka Elišky';
// The "Další" / "Dobře" buttons of every line can be pressed only after this many seconds.
const OK_DELAY_S = 5;

const warning = (_: 'm' | 'f' | null) => `Mimochodem, všimla jsem si, že si na Instagramu píšeš s naší Eliškou. Dej si na ní pozor.`;

const LINES = [
    'Ahoj! Nechceš štrúdl? Právě jsem ho upekla a ještě je teplý.',
    'A nechceš si schovat kočku k nám do kočkovatelny? Bude se jí u nás líbit.'
];
const farewell = (gender: 'm' | 'f' | null) => `Kdybys cokoli ${gender === 'f' ? 'potřebovala' : 'potřeboval'}, jsem tady.`;

// The few things she needs from the scene (the event bus and the player's gender are handed in, not imported).
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- callback args are whatever the event carries
interface Bus { emit (event: string, ...args: unknown[]): unknown; on (event: string, fn: (...args: any[]) => void): unknown }

export interface MomChatHost
{
    bus: Bus;
    playerGender (): 'm' | 'f' | null;
    scene: Scene;
    getPlayer (): Phaser.GameObjects.Sprite;
    toScreenCoords (x: number, y: number): { x: number; y: number };
    characterLabel (): string;
    characterId (): string;
    resetPlayerToIdle (): void;
}

export class MomChat
{
    private sprite?: Phaser.GameObjects.Sprite;
    private extras: Phaser.GameObjects.GameObject[] = [];
    private timers: Phaser.Time.TimerEvent[] = [];
    // 0 = idle (not talking), 1..LINES.length = showing LINES[step - 1], LINES.length + 1 = warning shown,
    // LINES.length + 2 = farewell shown; back to 0 once dismissed, ready to talk again
    private step = 0;
    private open = false;
    // The farewell's "Dobře" button (and Enter) works only from this moment on.
    private okUnlockAt = 0;

    constructor (private host: MomChatHost)
    {
        // Physical Enter only dismisses the final farewell line, same as before: the "Konverzovat s
        // mamkou Elišky" button is itself Enter-focusable, so a held/repeated Enter that opens the
        // conversation would otherwise also fire this handler and skip straight past the strudel line.
        host.bus.on('hud-enter', () => { if (this.step === LINES.length + 2 && Date.now() >= this.okUnlockAt) this.advance(); });
        // The "Další" / "Dobře" buttons step through her lines.
        host.bus.on('story-dialog-ok', () => { if (Date.now() >= this.okUnlockAt) this.advance(); });
    }

    get active () { return this.open; }

    show ()
    {
        if (this.sprite) return;
        const pos = this.host.toScreenCoords(MOM_IMAGE_X, MOM_FEET_IMAGE_Y);
        const scene = this.host.scene;
        const depth = pos.y / 1000;
        this.sprite = scene.add.sprite(pos.x, pos.y, MOM_TEXTURE, 0).setOrigin(0.5, 1).setDepth(depth);

        // She blinks every few seconds.
        const blink = () => {
            if (!this.sprite) return;
            this.sprite.setFrame(1);
            this.timers.push(scene.time.delayedCall(150, () => this.sprite?.setFrame(0)));
            this.timers.push(scene.time.delayedCall(2200 + Math.random() * 3200, blink));
        };
        this.timers.push(scene.time.delayedCall(1500, blink));

        // Steam rising from the mug: three little puffs that drift up and fade, one after another.
        for (let i = 0; i < 3; i++)
        {
            const puff = scene.add.rectangle(pos.x + MUG_OFFSET.x + (i - 1) * 6, pos.y + MUG_OFFSET.y, 6, 6, 0xffffff, 0.7).setDepth(depth + 0.0005);
            scene.tweens.add({ targets: puff, y: puff.y - 34, alpha: 0, duration: 1800, delay: i * 600, repeat: -1, ease: 'Sine.easeOut',
                onRepeat: () => { puff.x = pos.x + MUG_OFFSET.x + (Math.random() - 0.5) * 14; } });
            this.extras.push(puff);
        }
    }

    hide ()
    {
        this.timers.forEach(t => t.remove());
        this.timers = [];
        this.extras.forEach(e => { this.host.scene.tweens.killTweensOf(e); e.destroy(); });
        this.extras = [];
        this.sprite?.destroy();
        this.sprite = undefined;
        if (this.open) this.close();
    }

    // The conversation no longer starts by itself: the "Konverzovat s mamkou Elišky" button (shown in the
    // tree_rozhovortrigger area) calls begin(). She can be talked to again any number of times.
    get canStart () { return !!this.sprite && !this.open && this.step === 0; }

    begin ()
    {
        if (this.canStart) this.start();
    }

    private say (text: string, okLabel: string, okDelay = OK_DELAY_S)
    {
        this.okUnlockAt = Date.now() + okDelay * 1000;
        this.host.bus.emit('story-dialog-state', { open: true, speaker: SPEAKER, text, portraitUrl: momIconUrl, okLabel, okDelay: okDelay || undefined });
    }

    private start ()
    {
        this.open = true;
        this.step = 1;
        this.host.resetPlayerToIdle();
        this.say(LINES[0], 'Další');
    }

    // Steps through her lines (strudel, cat, the Eliška warning) and then the farewell, one "Další"/"Dobře" click at a time.
    advance ()
    {
        if (!this.open) return;

        if (this.step < LINES.length) { this.step++; this.say(LINES[this.step - 1], 'Další'); }
        else if (this.step === LINES.length) { this.step++; this.say(warning(this.host.playerGender()), 'Další'); }
        else if (this.step === LINES.length + 1) { this.step++; this.say(farewell(this.host.playerGender()), 'Dobře'); }
        else this.close();
    }

    private close ()
    {
        this.open = false;
        this.step = 0;
        markMini('mamka');
        // No score here (the mum only warns the player): the section counts as done once she has been listened to.
        reportTask('strom', 0, 0, 'Rozhovor s mamkou Elišky ve stromovém domě: varování před účtem Eliška na Instagramu.');
        this.host.bus.emit('story-dialog-state', { open: false });
    }
}
