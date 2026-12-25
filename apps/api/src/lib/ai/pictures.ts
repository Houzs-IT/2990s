// Photos and files, for the AI Connector: getting one from the person (./files.ts), and looking at one.

import { modelOf, sofaModelOf } from '@2990s/shared/pos/catalogue';
import { z } from 'zod';
import { maintenance, pickCard, rowsOf } from './catalogue';
import { KINDS, uploadLink } from './files';
import { EVERYONE, Refusal, WithPictures, anyone, name, pick, read, words, type Kit, type Picture, type Tool } from './kit';

/** A photo the POS keeps in Houzs, by the address it has there. */
async function stored(k: Kit, address: string): Promise<Picture> {
  if (/^https?:\/\//i.test(address)) throw new Refusal(`That photo is on another site: ${address}`);
  return k.picture(address.startsWith('/') ? address : `/${address}`, 'houzs');
}

export const FILE_TOOLS: Tool[] = [
  read({
    name: 'upload_link', title: 'Get a photo or file from the person', area: 'Photos and files', who: EVERYONE, may: anyone, forChanges: true,
    about: 'Makes a link for the person to send one photo, slip, document or video. The other tools take it by its file_id.',
    hint: 'This app cannot pass on a picture given in the chat, so use this whenever a tool needs one. Give the person the link, and go on once they say it is sent. One link for each file; it lasts half an hour.',
    args: { kind: z.enum(KINDS), for: name('What it is, in a few words. They see it on the page, e.g. "Slip for Mr Tan\'s deposit"', 120) },
    run: async (k, a) => {
      const { link, id } = await uploadLink(k.env, k.site, k.caller.userId, a.kind, a.for);
      return { link, file_id: id, next: 'Give the person the link. When they say the file is sent, look at it with see_photo if you need to read it, then pass file_id to the tool that needs it.' };
    },
  }),
  read({
    name: 'see_photo', title: 'Look at a photo', area: 'Photos and files', who: EVERYONE, may: anyone,
    about: 'Shows a photo: of a product in the Catalog, of one of a sofa\'s compartments, or one the person just sent, such as a payment slip.',
    hint: 'To record a payment, read the amount, bank and reference off the slip here, and check them with the person.',
    args: { file_id: words(60, 'A file the person sent through upload_link').optional(), product: words(200, 'A product in the Catalog').optional(), compartment: words(40, 'With a sofa: this compartment of it').optional() },
    run: async (k, a) => {
      if (!a.file_id === !a.product) throw new Refusal('Say one thing to look at: a file_id, or a product.');
      if (a.file_id) {
        const f = await k.file(a.file_id);
        if (!f.type.startsWith('image/')) return { file: f.name, type: f.type, note: 'It has arrived, but only a photo can be shown here. Ask the person what it says.' };
        return new WithPictures({ file: f.name }, [{ name: f.name, type: f.type, data: await f.read() }]);
      }
      const card = await pickCard(k, a.product!);
      const model = modelOf(card.row);
      if (a.compartment) {
        if (!model || card.category !== 'SOFA') throw new Refusal(`${card.name} has no compartments.`);
        const { compartments } = sofaModelOf(model, await rowsOf(k, { baseModel: model.model_code, category: 'SOFA' }), [], await maintenance(k));
        const c = pick(compartments, a.compartment, (x) => [x.normalizedCode, x.label], `compartment of ${card.name}`);
        if (!c.imageKey || !/^sofa-compartments\//.test(c.imageKey)) throw new Refusal(`${c.normalizedCode} has no photo of its own.`);
        return new WithPictures({ product: card.name, compartment: c.normalizedCode }, [await stored(k, `/maintenance-config/sofa-compartments/${encodeURIComponent(c.code)}/photo/${encodeURIComponent(c.imageKey)}`)]);
      }
      if (!model?.photo_url) throw new Refusal(`${card.name} has no photo.`);
      return new WithPictures({ product: card.name }, [await stored(k, model.photo_url)]);
    },
  }),
];
