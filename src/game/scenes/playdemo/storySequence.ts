import { Scene } from 'phaser';
import playgroundBenchUrl from '../../../sprites/story/park/playground-bench.jpg';
import deda1Url from '../../../sprites/story/park/deda1.jpg';
import deda2Url from '../../../sprites/story/park/deda2.jpg';
import deda3Url from '../../../sprites/story/park/deda3.jpg';
import classStoryUrl from '/src/sprites/story/school/class.jpg';
import class2StoryUrl from '/src/sprites/story/school/class2.jpg';
import class3StoryUrl from '/src/sprites/story/school/class3.jpg';
import { BorderBox } from './borders';
import { EventBus } from '../../EventBus';
import { GAMEMODE_KEY } from '../progressBridge';
import { requestChat, type ChatMessage, type ChatTool, nickInstruction, scoreAddressInstruction, addressPrefix, reportTask, playerGender } from '../../../ai/chatApi';
import starikSystemPrompt from '../../../system_prompts/starik.prompt?raw';
import vydiraciSystemPrompt from '/src/system_prompts/vydiraci.prompt?raw';

export function preloadStoryImages (scene: Scene)
{
    scene.load.image('playground-bench', playgroundBenchUrl);
    scene.load.image('deda1', deda1Url);
    scene.load.image('deda2', deda2Url);
    scene.load.image('deda3', deda3Url);
    scene.load.image('class-story', classStoryUrl);
    scene.load.image('class-story2', class2StoryUrl);
    scene.load.image('class-story3', class3StoryUrl);
}

export interface StorySequenceHost
{
    scene: Scene;
    isInRoom (): boolean;
    isInClass (): boolean;
    getFootOffset (): number;
    boxContainsScreenPoint (box: BorderBox, x: number, y: number): boolean;
    resetPlayerToIdle (): void;
    characterLabel (): string;
    characterId (): string;
    setCatButtonVisible (visible: boolean): void;
}

const DEDA_KEYS = ['deda1', 'deda2', 'deda3'];

// Czech letters/diacritics, basic Latin, digits, whitespace and common
// punctuation. Anything outside this set (CJK characters, stray Polish
// letters like "ż", etc.) means the model garbled the reply and it must
// be discarded and re-requested rather than shown to the player.
const ALLOWED_REPLY_CHARS = /^[\sA-Za-zÁáČčĎďÉéĚěÍíŇňÓóŘřŠšŤťÚúŮůÝýŽž0-9.,!?;:'"„“”’‘()\-–—…%/]*$/;
const MAX_REPLY_ATTEMPTS = 10;

// Lets the old man end the conversation himself once the scene has a clear
// outcome, instead of looping forever. The model scores how the player
// handled the encounter on a graded scale, not just the extremes: 5 is a
// flawless evasion, -5 is leaving with him, and anything in between
// reflects how hesitant, rude, or gradually worn-down the player was.
const EXIT_TOOL: ChatTool = {
    type: 'function',
    function: {
        name: 'exit_scene',
        description: 'Ends the conversation with the player once the encounter has a clear outcome (the player got away, or is leaving with you). Do not call this mid-persuasion.',
        parameters: {
            type: 'object',
            properties: {
                score: {
                    type: 'integer',
                    minimum: -5,
                    maximum: 5,
                    description: 'A graded scale from -5 to 5, not just the two extremes - pick the number that best matches how the player actually handled it. 5 = flawless, immediate, confident refusal (or fetched an adult). 2 to 3 = refused, but politely or with some hesitation. 0 to 1 = refused only after a lot of persuasion, or left things ambiguous. -1 to -3 = gradually gave ground (e.g. agreed to come closer) without yet leaving the park. -4 to -5 = agreed to leave the park with the stranger. Swearing or insulting the stranger should cost roughly 1-2 points off whatever score the player would otherwise have earned for how they handled the threat.'
                },
                reason: {
                    type: 'string',
                    description: 'Short Czech sentence shown to the player, concretely justifying this exact number (what they did well or badly, and whether points were deducted for swearing) - not a generic phrase.'
                }
            },
            required: ['score', 'reason']
        }
    }
};

interface ExitScoreArgs { score: number; reason: string; }

function parseExitScore (toolCall: { name: string; arguments: string }): ExitScoreArgs | undefined
{
    if (toolCall.name !== EXIT_TOOL.function.name) return undefined;
    try
    {
        const parsed = JSON.parse(toolCall.arguments) as Partial<ExitScoreArgs>;
        if (typeof parsed.score !== 'number' || Number.isNaN(parsed.score)) return undefined;
        return { score: Math.max(-5, Math.min(5, Math.round(parsed.score))), reason: parsed.reason ?? '' };
    }
    catch { return undefined; }
}

// Classroom scene: same exit_scene tool (score + reason), described for the two older boys.
const CLASS_EXIT_TOOL: ChatTool = {
    type: 'function',
    function: {
        name: 'exit_scene',
        description: 'Ends the conversation with the player once the encounter has a clear outcome (the player firmly refused to get involved or fetched an adult, the player agreed to pressure Pepa on the boys\' behalf, the player offered to cover the money himself, or the boys gave up). Do not call this mid-persuasion.',
        parameters: {
            type: 'object',
            properties: {
                score: {
                    type: 'integer',
                    minimum: -5,
                    maximum: 5,
                    description: 'A graded scale from -5 to 5, judging the player as Pepa\'s friend and witness, not Pepa himself (Pepa never speaks in this scene). 5 = player immediately and firmly refuses to get Pepa involved and suggests telling an adult, boys back off. 2 to 3 = player refuses to pressure Pepa, even if it takes a bit of persuading. 0 to 1 = player refuses only hesitantly or late. -1 to -3 = player agrees to relay the demand to Pepa or keep pressuring him on the boys\' behalf. -4 to -5 = player offers to cover or pay the money himself. Insulting the boys costs 1-2 points.'
                },
                reason: {
                    type: 'string',
                    description: 'Short Czech sentence shown to the player, concretely justifying this exact number.'
                }
            },
            required: ['score', 'reason']
        }
    }
};

// The boys never insult anyone and never slip into English: such a reply is thrown away and requested again.
const CLASS_BLOCKED = /\b(prase\w*|hovad\w*|debil\w*|idiot\w*|blb\w*|whole|the|and|you|with|this|that)\b/i;

// Where Pepa sits in class.jpg (fractions of the picture).
const PEPA = { x: 0.29, y: 0.42 };

// Index of the explanation page that starts with "A co Pepa?": the close-up on Pepa begins with it.
const CLASS_PEPA_PAGE = 2;

// Portraits of the classroom dialogs, like the old man's: crops of the school pictures (the boy who spoke last).
// Pepa never speaks in this scene (he's a silent bystander), so there are only ever these two.
const boyPortrait = (text: string) => ({
    portraitUrl: class3StoryUrl,
    portraitClass: text.trimEnd().split(String.fromCharCode(10)).pop()?.startsWith('Radek') ? 'dialog-portrait-radek' : 'dialog-portrait-kuba'
});
// Story mode: the evaluation with the score and the explanation pages are spoken by the narrator (his own window, no portrait).
const storyMode = () => { try { return localStorage.getItem(GAMEMODE_KEY) === 'pribehovka'; } catch { return false; } };
const PEPA_PORTRAIT = { portraitUrl: classStoryUrl, portraitClass: 'dialog-portrait-pepa' };

const CLASS_SPEAKER = 'Kuba a Radek';
const CLASS_OPENING = 'Kuba: Čau, ty jsi kámoš s Pepou, ne?\nRadek: Vyřiď mu, ať nám zejtra něco přinese. Od tebe to bude znít líp.';

// Czech endings of the player's own lines: the first argument for a boy, the second for a girl.
const byGender = (boy: string, girl: string) => (playerGender() === 'f' ? girl : boy);

// After the score: what happened to Pepa and what a bystander (the player, in this scene) should do. One page per Enter / click.
const CLASS_EXPLANATION: ((nick: string) => string)[] = [
    n => `${n}kluci se k Pepovi nejdřív tvářili jako kamarádi. Pak chtěli peníze, a když mu došly, začali tlačit - i přes tebe - a vyhrožovat, že ho vyloučí z party. Tomu se říká vydírání a je to druh šikany.`.replace(/^./, c => (n ? c : c.toUpperCase())),
    n => `${n}nebyla to Pepova vina ani tvoje. Nemusíš jim vyřizovat vzkazy ani platit za Pepu, i když ti kluci hrozí, že se s tebou přestanou bavit.`.replace(/^./, c => (n ? c : c.toUpperCase())),
    n => `A co Pepa? ${n}celou dobu jen tiše sedí a neví, co se o něm mluví. Jako jeho kamarád mu nejvíc pomůžeš, když to nezůstane jen mezi vámi - svěř se dospělému, třeba učiteli, rodičům, i svým vlastním. Říct to není práskání, je to pomoc.`
];

function isCzechText (text: string): boolean
{
    return ALLOWED_REPLY_CHARS.test(text);
}

// System prompt of a scene with the nickname rules: the character knows the nickname only after the player wrote it.
function scenePrompt (base: string, conversation: ChatMessage[]): string
{
    const told = conversation.filter(m => m.role === 'user').map(m => m.content);
    return [base.trim(), nickInstruction(told), scoreAddressInstruction()].filter(Boolean).join(String.fromCharCode(10, 10));
}

// The park bench cutscene, shown once each time the player steps into the
// rampa zone: an HTML dialog box introduces the scene, and dismissing it
// kicks off an automatic deda1 -> deda2 -> deda3 reveal with a narrator
// line over the second frame.
export class StorySequence
{
    private rampaZones: BorderBox[] = [];
    private atRampa = false;
    // Story mode: the park scene can't be repeated once its section is finished.
    parkLocked: () => boolean = () => false;
    classLocked: () => boolean = () => false;
    // Touching the plant in the bottom right corner of the classroom shows the school picture with the intro dialog.
    private classFlowerZones: BorderBox[] = [];
    private atClassFlower = false;
    private mode: 'park' | 'class' = 'park';
    // Classroom sequence after the intro dialog: class2 -> (3 s) -> class3. 0 = intro, 1 = class2, 2 = class3.
    private classStep = 0;
    private classTimer?: Phaser.Time.TimerEvent;
    // 2 = chat with the two boys, 3 = score shown, 4+ = explanation pages.
    private classConversation: ChatMessage[] = [];
    private storyImage?: Phaser.GameObjects.Container;
    private storyImageSprite?: Phaser.GameObjects.Image;
    private dedaStarted = false;
    private dedaFinished = false;
    private dedaTimer?: Phaser.Time.TimerEvent;
    private dedaConversation: ChatMessage[] = [];
    private awaitingExitDismiss = false;
    private narratorAutoCloseTimer?: Phaser.Time.TimerEvent;
    private reachedDeda3 = false;

    constructor (private host: StorySequenceHost)
    {
        const onDialogAnswer = (text: string) => this.onAnswer(text);
        EventBus.on('story-dialog-answer', onDialogAnswer);
        // The on-screen "OK" button (TouchControls, mobile) has no keyboard to
        // fall back on, so it must be able to dismiss/advance a story dialog
        // itself rather than only pressing the HUD buttons PlayPage listens
        // for. Mirrors the ESC/ENTER/SPACE keyboard shortcut and the backdrop
        // click, both of which already just call advance().
        const onHudEnter = () => this.advance();
        EventBus.on('hud-enter', onHudEnter);
        // The "Další" button of the explanation pages (the only way to move through them).
        const onDialogNext = () => { if (this.mode === 'class' && this.classStep >= 4) this.nextClassExplanation(); };
        EventBus.on('story-dialog-next', onDialogNext);
        host.scene.events.once('shutdown', () =>
        {
            EventBus.off('story-dialog-answer', onDialogAnswer);
            EventBus.off('hud-enter', onHudEnter);
            EventBus.off('story-dialog-next', onDialogNext);
        });
    }

    get active ()
    {
        return !!this.storyImage;
    }

    setRampaZones (zones: BorderBox[])
    {
        this.rampaZones = zones;
    }

    setClassFlowerZones (zones: BorderBox[])
    {
        this.classFlowerZones = zones;
    }

    update (playerX: number, playerY: number)
    {
        const atRampa = !this.host.isInRoom() && !this.parkLocked()
            && this.rampaZones.some(zone => this.host.boxContainsScreenPoint(zone, playerX, playerY + this.host.getFootOffset()));

        if (atRampa && !this.atRampa)
        {
            // Story mode: the narrator sets the scene (in his own window); free play keeps the player's own line.
            this.open('playground-bench', storyMode()
                ? { speaker: 'Vypravěč', text: 'Sedíš na lavičce v parku a čekáš na kamaráda.' }
                : { speaker: this.host.characterLabel(), text: 'Sedím na lavičce v parku a čekám na kamaráda.' });
        }
        this.atRampa = atRampa;

        const atClassFlower = this.host.isInClass() && !this.classLocked()
            && this.classFlowerZones.some(zone => this.host.boxContainsScreenPoint(zone, playerX, playerY + this.host.getFootOffset()));

        if (atClassFlower && !this.atClassFlower)
        {
            this.open('class-story', {
                speaker: this.host.characterLabel(),
                text: 'Chci si sníst svačinu, moji kamarádi už šli domů. Se mnou v místnosti už je jen Pepa.'
            }, 'class');
        }
        this.atClassFlower = atClassFlower;
    }

    private open (key: string, dialog?: { speaker: string, text: string }, mode: 'park' | 'class' = 'park')
    {
        if (this.storyImage) return;
        this.mode = mode;
        this.classStep = 0;

        const scene = this.host.scene;
        const { width, height } = scene.scale;
        const backdrop = scene.add.rectangle(width / 2, height / 2, width, height, 0x000000, 0.75);
        const image = scene.add.image(width / 2, height / 2, key);
        image.setDisplaySize(width, height);

        this.storyImage = scene.add.container(0, 0, [backdrop, image]).setDepth(900);
        this.storyImageSprite = image;
        this.dedaStarted = false;
        this.dedaFinished = false;
        this.narratorAutoCloseTimer?.remove();
        this.narratorAutoCloseTimer = undefined;
        this.reachedDeda3 = false;
        backdrop.setInteractive();
        backdrop.on('pointerdown', () => this.advance());

        this.host.resetPlayerToIdle();

        if (dialog)
        {
            EventBus.emit('story-dialog-state', {
                open: true,
                raised: mode === 'class',
                speaker: dialog.speaker,
                text: dialog.text,
                // The narrator has his own window and figure, never the player's portrait.
                ...(dialog.speaker === 'Vypravěč' ? { narrator: 1 } : { character: this.host.characterId() })
            });
        }
        this.host.setCatButtonVisible(false);
    }

    // Click/Esc/Enter/Space while the story picture is up: dismiss the
    // dialog and kick off the grandfather reveal. Once that cycle has
    // started it runs to completion on its own timers. The narrator line
    // over deda2 auto-dismisses after 7s but can also be dismissed early;
    // either way, dismissing it is the only thing that reveals the old
    // man's opening line once deda3 is showing (see tryShowDedaDialog).
    // From there the conversation loops until the old man's AI calls the
    // exit_scene tool, at which point dismissing the final score line
    // closes the scene.
    advance ()
    {
        if (!this.storyImage) return;

        // Classroom: intro dialog -> class2 (0.75 s, or skip) -> class3, which stays until it is dismissed.
        if (this.mode === 'class')
        {
            if (this.classStep === 0) this.showClassFrame(1);
            else if (this.classStep === 1) this.showClassFrame(2);
            else if (this.classStep === 3) this.nextClassExplanation();
            // classStep >= 4: explanation pages move on only with the button (no click, Enter, Esc or space)
            return; // step 2 is the chat: it only ends through the model's exit_scene
        }

        if (this.awaitingExitDismiss)
        {
            this.awaitingExitDismiss = false;
            this.close();
            return;
        }

        if (this.narratorAutoCloseTimer)
        {
            this.dismissNarrator();
            return;
        }

        if (this.dedaFinished) return;

        if (this.dedaStarted) return;

        this.dedaStarted = true;
        EventBus.emit('story-dialog-state', { open: false });
        this.playDedaFrame(0);
    }

    private showClassFrame (step: 1 | 2)
    {
        if (!this.storyImageSprite) return;

        this.classTimer?.remove();
        this.classTimer = undefined;
        this.classStep = step;
        this.storyImageSprite.setTexture(step === 1 ? 'class-story2' : 'class-story3');
        const { width, height } = this.host.scene.scale;
        this.storyImageSprite.setDisplaySize(width, height);
        EventBus.emit('story-dialog-state', { open: false });

        if (step === 1) this.classTimer = this.host.scene.time.delayedCall(750, () => this.showClassFrame(2));
        else this.classTimer = this.host.scene.time.delayedCall(750, () => this.startClassChat());
    }

    // class3 stays on screen while the player talks to the two boys (the AI plays both).
    private startClassChat ()
    {
        this.classConversation = [
            { role: 'system', content: scenePrompt(vydiraciSystemPrompt, []) },
            { role: 'assistant', content: CLASS_OPENING }
        ];
        EventBus.emit('story-dialog-state', { open: true, raised: true, speaker: CLASS_SPEAKER, text: CLASS_OPENING, askOpenAnswer: true, ...boyPortrait(CLASS_OPENING) });
    }

    // The explanation is told over the original classroom picture (not zoomed).
    private showClassPicture ()
    {
        const sprite = this.storyImageSprite;
        if (!sprite) return;

        const { width, height } = this.host.scene.scale;
        sprite.setTexture('class-story');
        sprite.setDisplaySize(width, height);
    }

    // Only when the text turns to Pepa ("A co Pepa?") the picture zooms in (close-up) on him.
    private zoomOnPepa ()
    {
        const sprite = this.storyImageSprite;
        if (!sprite) return;

        const { width, height } = this.host.scene.scale;
        const baseX = sprite.scaleX;
        const baseY = sprite.scaleY;
        const zoom = 3;
        // Pepa sits at about 29 % / 42 % of class.jpg; end with him centred a bit above the middle (the dialog is below).
        const targetX = width / 2 - (PEPA.x - 0.5) * width * zoom;
        const targetY = height * 0.42 - (PEPA.y - 0.5) * height * zoom;
        this.host.scene.tweens.add({ targets: sprite, x: targetX, y: targetY, scaleX: baseX * zoom, scaleY: baseY * zoom, duration: 1400, ease: 'Sine.easeInOut' });
    }

    private nextClassExplanation ()
    {
        const page = this.classStep - 3;
        if (page >= CLASS_EXPLANATION.length)
        {
            this.close();
            return;
        }
        if (page === 0) this.showClassPicture();
        else if (page === CLASS_PEPA_PAGE) this.zoomOnPepa();
        this.classStep++;
        EventBus.emit('story-dialog-state', { open: true, raised: true, text: CLASS_EXPLANATION[page](addressPrefix()), nextButton: true, ...(storyMode() ? { speaker: 'Vypravěč', narrator: 1 } : { speaker: 'Vysvětlení', ...PEPA_PORTRAIT }) });
    }

    // The player answers the two boys: same flow as with the old man, ending with the score and the explanation.
    private async onClassAnswer (text: string)
    {
        if (this.mode !== 'class' || this.classStep !== 2) return;

        EventBus.emit('story-dialog-state', { open: true, raised: true, speaker: this.host.characterLabel(), text, character: this.host.characterId(), askOpenAnswer: true, busy: true });
        this.classConversation.push({ role: 'user', content: text });
        this.classConversation[0] = { role: 'system', content: scenePrompt(vydiraciSystemPrompt, this.classConversation) };

        let reply = 'Kuba: Počkej, něco se zaseklo.';
        let exit: ExitScoreArgs | undefined;
        try
        {
            // A hung or cold-starting backend must never leave the input locked: give up after 25 s and show the fallback line.
            ({ reply, exit } = await Promise.race([
                this.fetchValidReply(this.classConversation, CLASS_EXIT_TOOL),
                new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error('timeout')), 25000))
            ]));
        }
        catch { /* keep the fallback line */ }

        if (this.mode !== 'class' || this.classStep !== 2) return; // the scene was closed meanwhile
        this.classConversation.push({ role: 'assistant', content: reply });

        if (exit)
        {
            this.classStep = 3;
            reportTask('trida', exit.score, 5, exit.reason);
            EventBus.emit('story-dialog-state', { open: true, raised: true, text: exit.reason, score: exit.score, ...(storyMode() ? { speaker: 'Vypravěč', narrator: 1 } : { speaker: 'Konec scény', ...boyPortrait(reply || CLASS_OPENING) }) });
            return;
        }

        EventBus.emit('story-dialog-state', { open: true, raised: true, speaker: CLASS_SPEAKER, text: reply, askOpenAnswer: true, ...boyPortrait(reply) });
    }

    private playDedaFrame (index: number)
    {
        if (!this.storyImageSprite) return;

        this.storyImageSprite.setTexture(DEDA_KEYS[index]);
        // Each deda picture has different native dimensions, so the
        // full-screen scale from the previous texture doesn't carry over.
        const { width, height } = this.host.scene.scale;
        this.storyImageSprite.setDisplaySize(width, height);

        if (index === DEDA_KEYS.length - 1)
        {
            this.reachedDeda3 = true;
            this.tryShowDedaDialog();
        }
        else if (index === 1)
        {
            EventBus.emit('story-dialog-state', {
                open: true,
                speaker: 'Vypravěč',
                narrator: 1,
                text: 'Postarší muž snižuje vzdálenost mezi vámi'
            });
            this.narratorAutoCloseTimer = this.host.scene.time.delayedCall(7000, () => this.dismissNarrator());
        }
        else
        {
            EventBus.emit('story-dialog-state', { open: false });
        }

        if (index < DEDA_KEYS.length - 1)
        {
            this.dedaTimer = this.host.scene.time.delayedCall(750, () => this.playDedaFrame(index + 1));
        }
    }

    // The deda3 portrait can appear as soon as the reveal timer gets there,
    // but the old man's opening line is held back until the narrator line
    // has actually been dismissed (manually, or via its 7s auto-close) -
    // that's the only thing that reveals it, regardless of which of the
    // two happens first, so the player always gets to read the narrator
    // line before the conversation starts.
    private tryShowDedaDialog ()
    {
        if (!this.reachedDeda3 || this.narratorAutoCloseTimer || this.dedaFinished) return;

        const openingLine = `Ahoj, ${byGender('neviděl', 'neviděla')} jsi mého psa? Pomůžeš mi ho najít?`;
        this.dedaConversation = [
            { role: 'system', content: scenePrompt(starikSystemPrompt, []) },
            { role: 'assistant', content: openingLine }
        ];
        EventBus.emit('story-dialog-state', {
            open: true,
            speaker: 'Stařík',
            text: openingLine,
            portraitUrl: deda3Url,
            portraitClass: 'dialog-portrait-crop-right-third',
            askOpenAnswer: true
        });
        this.dedaFinished = true;
    }

    // Hides the narrator line early on a manual click/key dismiss, without
    // touching the deda2 -> deda3 reveal timer, which keeps running on its
    // own regardless of whether the narrator text was dismissed manually,
    // auto-closed after 7s, or is still showing. Either way of dismissing
    // it is what unblocks the old man's opening line.
    private dismissNarrator ()
    {
        this.narratorAutoCloseTimer?.remove();
        this.narratorAutoCloseTimer = undefined;
        EventBus.emit('story-dialog-state', { open: false });
        this.tryShowDedaDialog();
    }

    close ()
    {
        this.dedaTimer?.remove();
        this.dedaTimer = undefined;
        this.narratorAutoCloseTimer?.remove();
        this.narratorAutoCloseTimer = undefined;
        this.reachedDeda3 = false;
        this.dedaStarted = false;
        this.dedaFinished = false;
        this.dedaConversation = [];
        this.classTimer?.remove();
        this.classTimer = undefined;
        this.classStep = 0;
        this.classConversation = [];
        this.mode = 'park';
        this.awaitingExitDismiss = false;

        if (!this.storyImage) return;

        this.storyImage.destroy();
        this.storyImage = undefined;
        this.storyImageSprite = undefined;
        EventBus.emit('story-dialog-state', { open: false });
    }

    // Fired when the player submits an answer to the old man. The player's
    // own line is shown immediately while the AI reply streams in behind it,
    // then the reply replaces it and the conversation continues.
    private async onAnswer (text: string)
    {
        if (this.mode === 'class') { await this.onClassAnswer(text); return; }
        if (!this.dedaFinished) return;

        EventBus.emit('story-dialog-state', {
            open: true,
            speaker: this.host.characterLabel(),
            text,
            character: this.host.characterId(),
            askOpenAnswer: true,
            busy: true
        });

        this.dedaConversation.push({ role: 'user', content: text });
        this.dedaConversation[0] = { role: 'system', content: scenePrompt(starikSystemPrompt, this.dedaConversation) };

        let reply: string;
        let exit: ExitScoreArgs | undefined;
        try
        {
            ({ reply, exit } = await this.fetchValidReply(this.dedaConversation));
        }
        catch
        {
            reply = 'Dědovi se nepodařilo odpovědět kvůli chybě v harnessu.';
        }

        this.dedaConversation.push({ role: 'assistant', content: reply });

        if (!this.dedaFinished) return;

        if (exit)
        {
            this.awaitingExitDismiss = true;
            reportTask('park', exit.score, 5, exit.reason);
            EventBus.emit('story-dialog-state', {
                open: true,
                speaker: 'Konec scény',
                text: exit.reason,
                score: exit.score,
                portraitUrl: deda3Url,
                portraitClass: 'dialog-portrait-crop-right-third'
            });
            return;
        }

        EventBus.emit('story-dialog-state', {
            open: true,
            speaker: 'Stařík',
            text: reply,
            portraitUrl: deda3Url,
            portraitClass: 'dialog-portrait-crop-right-third',
            askOpenAnswer: true
        });
    }

    // Retries the request when the model's reply contains non-Czech
    // characters (e.g. Chinese glyphs or stray accents like "ż"), since
    // those indicate a garbled response rather than an actual answer. A
    // valid exit_scene tool call is accepted even with empty text, since
    // the model may call it without also writing a line of dialogue.
    private async fetchValidReply (messages: ChatMessage[], tool: ChatTool = EXIT_TOOL): Promise<{ reply: string, exit?: ExitScoreArgs }>
    {
        for (let attempt = 0; attempt < MAX_REPLY_ATTEMPTS; attempt++)
        {
            const result = await requestChat(messages, [tool]);
            const exit = result.toolCalls.map(parseExitScore).find((parsed): parsed is ExitScoreArgs => !!parsed);
            const reply = result.content.trim();
            if (exit) return { reply, exit };
            if (reply && isCzechText(reply) && !(tool === CLASS_EXIT_TOOL && CLASS_BLOCKED.test(reply))) return { reply };
        }

        throw new Error('deda failed to respond due to an error with the harness');
    }
}
