import { Image, type ImageSourcePropType } from 'react-native';

/** The Daylight icons as template images, made from the kit's icons.json, so no SVG library is needed. */
const ICONS = {
  allread: require('./icons/allread.png'),
  archive: require('./icons/archive.png'),
  back: require('./icons/back.png'),
  bars: require('./icons/bars.png'),
  cards: require('./icons/cards.png'),
  chat: require('./icons/chat.png'),
  check: require('./icons/check.png'),
  clock: require('./icons/clock.png'),
  close: require('./icons/close.png'),
  contents: require('./icons/contents.png'),
  down: require('./icons/down.png'),
  exit: require('./icons/exit.png'),
  eye: require('./icons/eye.png'),
  eyeoff: require('./icons/eyeoff.png'),
  feeds: require('./icons/feeds.png'),
  logs: require('./icons/logs.png'),
  more: require('./icons/more.png'),
  open: require('./icons/open.png'),
  paper: require('./icons/paper.png'),
  person: require('./icons/person.png'),
  plus: require('./icons/plus.png'),
  refresh: require('./icons/refresh.png'),
  right: require('./icons/right.png'),
  save: require('./icons/save.png'),
  'save-full': require('./icons/save-full.png'),
  search: require('./icons/search.png'),
  server: require('./icons/server.png'),
  settings: require('./icons/settings.png'),
  'sidebar-hide': require('./icons/sidebar-hide.png'),
  'sidebar-show': require('./icons/sidebar-show.png'),
  share: require('./icons/share.png'),
  shield: require('./icons/shield.png'),
  trash: require('./icons/trash.png'),
  up: require('./icons/up.png'),
  'up-full': require('./icons/up-full.png'),
  warn: require('./icons/warn.png'),
} satisfies Record<string, ImageSourcePropType>;

export type IconName = keyof typeof ICONS;

/** Decorative: the control around it carries the name. `turned` makes the thumb point down. */
export function Icon({ name, color, size = 22, turned }: { name: IconName; color: string; size?: number; turned?: boolean }) {
  return (
    <Image
      source={ICONS[name]}
      accessible={false}
      style={[{ width: size, height: size, tintColor: color }, turned && { transform: [{ rotate: '180deg' }] }]}
    />
  );
}
