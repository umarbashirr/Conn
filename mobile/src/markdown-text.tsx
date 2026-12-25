import type { ReactElement, ReactNode } from 'react';
import { Linking, Platform, ScrollView, Text, View, type StyleProp, type TextStyle } from 'react-native';
import Markdown, { MarkdownIt, type RenderRules } from 'react-native-markdown-display';
import multimdTable from 'markdown-it-multimd-table';
import { currentScheme, zinc } from './theme/zinc';

const mono = Platform.select({ ios: 'Menlo', default: 'monospace' });

type StrikeToken = { markup: string; content: string };

type StrikeState = {
  pos: number;
  src: string;
  push: (type: string, tag: string, nesting: number) => StrikeToken;
};

type StrikeRule = (state: StrikeState, silent: boolean) => boolean;

type StrikeParser = {
  inline: {
    ruler: {
      before: (before: string, name: string, fn: StrikeRule) => void;
    };
  };
};

function strikethrough(md: StrikeParser): void {
  md.inline.ruler.before('emphasis', 'strike', (state, silent) => {
    const start = state.pos;
    if (state.src.charCodeAt(start) !== 126 || state.src.charCodeAt(start + 1) !== 126) return false;
    const end = state.src.indexOf('~~', start + 2);
    if (end < 0) return false;
    const inner = state.src.slice(start + 2, end);
    if (inner.trim() === '' || inner.includes('\n')) return false;
    if (!silent) {
      const open = state.push('s_open', 's', 1);
      open.markup = '~~';
      const text = state.push('text', '', 0);
      text.content = inner;
      const close = state.push('s_close', 's', -1);
      close.markup = '~~';
    }
    state.pos = end + 2;
    return true;
  });
}

const markdownIt = MarkdownIt({
  linkify: true,
  typographer: false,
}).use(strikethrough).use(multimdTable);

type Tone = 'prose' | 'faint';

function palette(tone: Tone) {
  const color = tone === 'faint' ? zinc.faint : zinc.text;
  const fontSize = tone === 'faint' ? 13.5 : 16;
  const lineHeight = tone === 'faint' ? 19 : 23;
  const text = { color, fontSize, lineHeight };
  // The space under every block, so a list, a table and a fence do not touch.
  const under = tone === 'faint' ? 4 : 10;
  return {
    body: text,
    text,
    textgroup: text,
    paragraph: {
      marginTop: 0,
      marginBottom: under,
    },
    heading1: { ...text, fontSize: 21, lineHeight: 27, fontWeight: '600' as const, marginTop: 10, marginBottom: 6 },
    heading2: { ...text, fontSize: 18, lineHeight: 24, fontWeight: '600' as const, marginTop: 10, marginBottom: 6 },
    heading3: { ...text, fontSize: 16, lineHeight: 22, fontWeight: '600' as const, marginTop: 6, marginBottom: 4 },
    heading4: { ...text, fontWeight: '600' as const },
    heading5: text,
    heading6: text,
    strong: { fontWeight: '700' as const },
    em: { fontStyle: 'italic' as const },
    s: { textDecorationLine: 'line-through' as const },
    link: { color: zinc.working, textDecorationLine: 'underline' as const },
    bullet_list: { marginBottom: under },
    ordered_list: { marginBottom: under },
    blockquote: {
      backgroundColor: 'transparent',
      borderColor: zinc.border,
      borderLeftWidth: 2,
      marginLeft: 0,
      paddingHorizontal: 10,
      marginBottom: under,
    },
    hr: { backgroundColor: zinc.border, height: 1, marginVertical: 8 },
    bullet_list_icon: { color, marginLeft: 2, marginRight: 8, fontSize, lineHeight },
    ordered_list_icon: { color, marginLeft: 2, marginRight: 8, fontSize, lineHeight },
    list_item: text,
    code_inline: {
      fontFamily: mono,
      backgroundColor: zinc.tile,
      color: zinc.text,
      borderWidth: 0,
      padding: 0,
      paddingHorizontal: 4,
      borderRadius: 4,
      fontSize: fontSize - 1,
    },
    fence: {
      fontFamily: mono,
      backgroundColor: zinc.raised,
      color: zinc.text,
      borderWidth: 0,
      borderRadius: 10,
      padding: 12,
      fontSize: 13.5,
      lineHeight: 20,
    },
    code_block: {
      fontFamily: mono,
      backgroundColor: zinc.raised,
      color: zinc.text,
      borderWidth: 0,
      borderRadius: 10,
      padding: 12,
      fontSize: 13.5,
      lineHeight: 20,
    },
    table: { flexGrow: 1, borderColor: zinc.border, borderWidth: 1, borderRadius: 10 },
    tr: { borderColor: zinc.border },
    th: { padding: 8, fontWeight: '600' as const },
    td: { padding: 8 },
  };
}

const built: Partial<Record<string, ReturnType<typeof palette>>> = {};

function styleFor(tone: Tone, scheme: string): ReturnType<typeof palette> {
  const key = `${scheme}:${tone}`;
  return (built[key] ??= palette(tone));
}

function fenceBody(content: string): string {
  return content.endsWith('\n') ? content.slice(0, -1) : content;
}

const COLUMN = 118;
const FILL = { minWidth: '100%' } as const;
const UNDER = { marginBottom: 10 } as const;
const BOX = { borderRadius: 10, marginBottom: 10 } as const;

function Code({ text, style }: { text: string; style: StyleProp<TextStyle> }): ReactElement {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={[BOX, { backgroundColor: zinc.raised }]} contentContainerStyle={FILL}>
      <Text selectable style={style}>{fenceBody(text)}</Text>
    </ScrollView>
  );
}

// What an agent wrote may come from a page it read. A link in it opens a web
// page, never another app or a pairing code.
const isWeb = (url: string): boolean => /^https?:\/\//i.test(url);

const rules: RenderRules = {
  textgroup: (node, children, _parent, styles) => (
    <Text key={node.key} selectable style={styles.textgroup}>
      {children as ReactNode}
    </Text>
  ),
  // Code keeps its lines and scrolls sideways: wrapped at phone width it no
  // longer reads as code.
  fence: (node, _children, _parent, styles, inherited) => <Code key={node.key} text={node.content} style={[inherited, styles.fence]} />,
  code_block: (node, _children, _parent, styles, inherited) => <Code key={node.key} text={node.content} style={[inherited, styles.code_block]} />,
  // A table wider than the phone scrolls rather than breaking its words.
  table: (node, children, _parent, styles) => {
    const columns = node.children[0]?.children[0]?.children.length ?? 1;
    return (
      <ScrollView key={node.key} horizontal showsHorizontalScrollIndicator={false} style={UNDER} contentContainerStyle={FILL}>
        <View style={[styles.table, { minWidth: columns * COLUMN }]}>{children}</View>
      </ScrollView>
    );
  },
  // Never fetched: the address alone would tell its server what an agent put
  // in it. The person opens it if they want to see it.
  image: (node, _children, _parent, styles) => {
    const { src, alt } = node.attributes as { src: string; alt?: string };
    if (!isWeb(src)) return <Text key={node.key} style={styles.text}>{alt || 'picture'}</Text>;
    return (
      <Text key={node.key} style={[styles.text, styles.link]} onPress={() => void Linking.openURL(src)}>
        {alt ? `${alt} (${src})` : src}
      </Text>
    );
  },
};

// The parser's time grows with the square of some texts (markdown-it 10, whose
// only fixes need a later one than the display library takes), and an agent may
// be passing on a stranger's. Past this it is shown as it is written.
const LONGEST = 20_000;

export function MarkdownText({ text, tone = 'prose' }: { text: string; tone?: Tone }): ReactElement {
  const scheme = currentScheme();
  if (text.length > LONGEST) return <Text selectable style={styleFor(tone, scheme).text}>{text}</Text>;
  return (
    <Markdown markdownit={markdownIt} style={styleFor(tone, scheme)} rules={rules} onLinkPress={isWeb}>
      {text}
    </Markdown>
  );
}
