import { writable } from 'svelte/store';
import { read, save } from '../lib/offline';
import type { ShopId } from '../lib/types';

/** The shop whose price is shown first, remembered on this phone. */
export const shopChoice = writable<ShopId>(read<ShopId>('shop') === 'tallink_silja' ? 'tallink_silja' : 'alko');
shopChoice.subscribe((shop) => save('shop', shop));
