// Product story's three routes: what sales show (/product-story/:modelId), what
// Marketing fills in (/marketing/story/:modelId) and what a customer's link opens
// (/story/:token, no sign-in). The screens are in components/story.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { usePublicStory, useStories, useStoriesKeptFresh, type StoriesState } from '../lib/product-story-api';
import { useProductModels } from '../lib/products/product-models-queries';
import { useMfgCatalog } from '../lib/queries';
import { useMarketingAccess } from '../lib/houzs-perms';
import { LongPage } from '../components/story/LongPage';
import { PhotoScreen } from '../components/story/PhotoScreen';
import { SalesScreen } from '../components/story/SalesScreen';
import { ShareMenu } from '../components/story/ShareMenu';
import { StartFromHome } from '../components/story/StartFromHome';
import type { HomeAction } from '../components/story/HomesView';
import { StoryEditor } from '../components/story/StoryEditor';
import { solid, useViewport } from '../components/story/parts';
import { LOOK, WRITTEN_ELSEWHERE, canOpen, ctaFor, isPhotosOnly, priceOf, seriesName, storyModels, storySeries, type StoryView } from '../components/story/story-model';
import css from '../components/story/story.module.css';

const Note = ({ children, onBack }: { children: ReactNode; onBack?: () => void }) => (
  <div className={css.root} style={{ padding: 32, fontSize: 16, lineHeight: 1.6, color: '#221F20' }}>
    <p role="status" style={{ margin: 0 }}>{children}</p>
    {onBack && <button type="button" onClick={onBack} style={{ minHeight: 44, marginTop: 12, padding: '0 20px', border: '1.5px solid #221F20', borderRadius: 999, background: 'transparent', color: '#221F20', font: 'inherit', cursor: 'pointer' }}>Back</button>}
  </div>
);

/** The long page filling the screen: as drawn from 1180 wide, the same but
 *  smaller on a tablet held upright, and in one column on a phone. */
const Scroller = ({ bg, label, children }: { bg: string; label: string; children: (phone: boolean) => ReactNode }) => {
  const { w } = useViewport();
  const phone = w < 760;
  return (
    <div className={`${css.root} ${css.stage}`} style={{ background: bg, overflowX: 'hidden' }} tabIndex={0} role="region" aria-label={label}>
      <div style={{ zoom: phone ? 1 : Math.min(1, w / 1180) }}>{children(phone)}</div>
    </div>
  );
};

export const ProductStory = () => {
  const { modelId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { w } = useViewport();
  const { canUseMarketing } = useMarketingAccess();
  const state = useStories();
  useStoriesKeptFresh();
  const models = useProductModels();
  const catalog = useMfgCatalog();
  const view = params.get('view');
  /* Back from the full story goes to the screen it was opened from. */
  const [from, setFrom] = useState<'photo' | 'homes' | null>(null);
  const show = (v: 'photo' | 'homes' | 'full' | null) => {
    if (v === 'full') setFrom(view === 'photo' || view === 'homes' ? view : null);
    setParams(v ? { view: v } : {}, { replace: true });
  };
  const leave = () => { if ((window.history.state as { idx?: number } | null)?.idx) void navigate(-1); else void navigate('/catalog', { replace: true }); };

  /* One that was read stays on the screen, also while it cannot be read again. */
  if (!state.data) return state.error ? <Note onBack={leave}>Could not load this story: {state.error.message}</Note> : <Note>Loading…</Note>;
  const story = state.data.stories.find((s) => s.modelId === modelId);
  if (!story || !canOpen(story.content)) return <Note onBack={leave}>This product has no story yet.</Note>;

  const modelName = models.data?.find((m) => m.id === modelId)?.name ?? story.modelName;
  const shown: StoryView = { modelName, category: story.category, series: story.series, seriesName: storySeries(story.series, seriesName(state.data?.series, story.series)), ...priceOf(story.series, story.content), spec: state.data?.specs?.[modelId] ?? [], content: story.content };
  /* The same SKU the Catalog card opens. */
  const sku = catalog.data?.find((r) => r.modelId === modelId && !r.onSofa);
  const choose = () => void navigate(sku ? `/configure/${sku.id}` : '/catalog');
  const share = { storyId: story.id, view: shown, price: shown.price };
  /* Not while the Catalog is still being read: a product that is not in it yet is not one that is off the POS. */
  const homeAction: HomeAction = (h) => (story.category === 'Sofa' && catalog.data ? <StartFromHome h={h} sku={sku?.id} name={modelName} series={story.series} /> : null);

  if (view === 'full' || w < 760) {
    return (
      <Scroller bg={LOOK[story.series].pageBg} label={`${modelName}, full story`}>
        {(phone) => (
          <LongPage view={shown} phone={phone} homeAction={homeAction} onBack={phone ? leave : () => show(from)} top={<ShareMenu {...share} at="header" />}
            foot={(
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
                {!phone && <><ShareMenu {...share} kind="pdf" at="footer" /><ShareMenu {...share} at="footer" /></>}
                <button type="button" onClick={choose} style={{ ...solid(story.series), padding: '0 28px' }}>{ctaFor(story.category)}</button>
              </div>
            )} />
        )}
      </Scroller>
    );
  }
  /* With nothing written there is no sales view to go back to, nor a full story to share it from. */
  if (isPhotosOnly(story.content)) return <PhotoScreen view={shown} homeAction={homeAction} onBack={leave} onFull={() => show('full')} onChoose={choose} top={<ShareMenu {...share} at="header" />} />;
  if (view === 'photo' || view === 'homes') return <PhotoScreen view={shown} atHomes={view === 'homes'} homeAction={homeAction} onBack={() => show(null)} onFull={() => show('full')} onChoose={choose} />;
  return (
    <SalesScreen view={shown} onBack={leave} onPhoto={() => show('photo')} onHomes={() => show('homes')} onFull={() => show('full')} onChoose={choose}
      {...(canUseMarketing && !state.data?.fromMarketing ? { onEdit: () => void navigate(`/marketing/story/${modelId}`) } : {})} />
  );
};

export const ProductStoryEditor = () => {
  const { modelId = '' } = useParams();
  const navigate = useNavigate();
  const models = useProductModels();
  const state = useStories();
  const atFirst = useRef(state);
  const { refetch } = state;
  /* Open on what is saved now, not on a copy from earlier. Whether it is still written here is
     settled then, and not again: nobody's words go from under their hands. */
  const [opened, setOpened] = useState<'here' | 'elsewhere' | null>(null);
  useEffect(() => {
    const open = (data: StoriesState | undefined) => setOpened(data?.fromMarketing ? 'elsewhere' : 'here');
    if (Date.now() - atFirst.current.dataUpdatedAt < 2_000) { open(atFirst.current.data); return; }
    let live = true;
    void refetch().then((r) => { if (live) open(r.data); });
    return () => { live = false; };
  }, [refetch]);
  const list = () => void navigate('/marketing?tab=story');
  const error = state.error ?? models.error;
  if (error) return <Note onBack={list}>Could not load this story: {error.message}</Note>;
  if (!opened || !state.data || !models.data) return <Note>Loading…</Note>;
  if (opened === 'elsewhere') return <Note onBack={list}>{WRITTEN_ELSEWHERE} What is published there is on the tablets within two minutes.</Note>;
  return (
    <StoryEditor key={modelId} models={storyModels(models.data, [modelId, ...state.data.stories.map((s) => s.modelId)])} state={state.data} modelId={modelId} story={state.data.stories.find((s) => s.modelId === modelId) ?? null}
      onLeave={list} onOpen={(id) => void navigate(`/marketing/story/${id}`, { replace: true })} />
  );
};

export const PublicStory = () => {
  const { token } = useParams();
  const story = usePublicStory(token);
  const name = story.data?.modelName;
  useEffect(() => { if (name) document.title = `${name} | 2990’s`; }, [name]);
  if (story.isLoading) return <Note>Loading…</Note>;
  if (!story.data) return <Note>This link is no longer open. Please ask your 2990’s sales person for a new one.</Note>;
  const view = story.data;
  return (
    <Scroller bg={LOOK[view.series].pageBg} label={view.modelName}>
      {(phone) => <LongPage view={view} phone={phone} />}
    </Scroller>
  );
};
