import {
  ProPresenter4Parser,
  ProPresenter5Parser,
  ProPresenter6Parser,
  ProPresenter7Parser,
} from 'propresenter-parser';
import type { Song } from '@anthem/shared';
import { newId } from '@anthem/shared';

interface ProSlideTextElement {
  plainText?: string;
}

interface ProSlide {
  label?: string;
  textElements?: ProSlideTextElement[];
}

interface ProSlideGroup {
  groupId?: string;
  groupLabel?: string;
  slides?: ProSlide[];
}

interface ProArrangementGroup {
  groupId?: string;
  groupLabel?: string;
}

interface ProArrangement {
  label?: string;
  groupOrder?: ProArrangementGroup[];
}

interface ProSong {
  properties?: {
    CCLISongTitle?: string;
    CCLIAuthor?: string;
    CCLIArtistCredits?: string;
    CCLISongNumber?: string | number;
    CCLIPublisher?: string;
    CCLICopyrightYear?: string | number;
  };
  slideGroups?: ProSlideGroup[];
  arrangements?: ProArrangement[];
}

export interface ImportedProSong {
  title: string;
  author: string;
  /** Performing artist (ProPresenter's CCLIArtistCredits). */
  artist: string;
  ccli: string;
  copyright: string;
  sections: Array<{ id: string; label: string; text: string; chords: string }>;
  arrangement: string[];
  warnings: string[];
}

function cleanText(input: string | undefined): string {
  if (!input) return '';
  return input
    .replace(/\r/g, '')
    .replace(/^['"],\s*\n?/, '')
    .replace(/\\?\*\*/g, '')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function baseTitle(filename: string): string {
  return filename
    .replace(/\.(pro|pro6|pro5|pro4|pro6x)$/i, '')
    .replace(/[_-]+/g, ' ')
    .trim();
}

function parseAny(text: string): ProSong {
  const version = text.match(/versionNumber\s*=\s*["']?(\d+)/i)?.[1] ?? '';
  const attempts: Array<() => ProSong> = version.startsWith('6')
    ? [() => ProPresenter6Parser(text) as unknown as ProSong, () => ProPresenter5Parser(text) as unknown as ProSong]
    : version.startsWith('5')
      ? [() => ProPresenter5Parser(text) as unknown as ProSong, () => ProPresenter6Parser(text) as unknown as ProSong]
      : version.startsWith('4')
        ? [() => ProPresenter4Parser(text) as unknown as ProSong, () => ProPresenter5Parser(text) as unknown as ProSong]
        : [
            () => ProPresenter6Parser(text) as unknown as ProSong,
            () => ProPresenter5Parser(text) as unknown as ProSong,
            () => ProPresenter4Parser(text) as unknown as ProSong,
          ];

  let lastError: unknown;
  for (const attempt of attempts) {
    try {
      return attempt();
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Could not parse the ProPresenter document.');
}

export function parseProPresenterFile(filename: string, buffer: Buffer): ImportedProSong {
  const raw = buffer.toString('utf8').replace(/^\uFEFF/, '');
  const isXml = raw.trimStart().startsWith('<');

  let parsed: ProSong;
  try {
    parsed = isXml
      ? parseAny(raw)
      : ((ProPresenter7Parser as unknown as (input: Uint8Array) => ProSong)(new Uint8Array(buffer)) as ProSong);
  } catch (error) {
    throw new Error(
      `Could not read this ProPresenter file. Supported: ProPresenter 4/5/6 XML and ProPresenter 7 .pro. ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }

  const groups = parsed.slideGroups ?? [];
  const warnings: string[] = [];
  const sections: ImportedProSong['sections'] = [];
  const sectionIdsByGroupId = new Map<string, string[]>();
  const genericGroupLabels = /^(song|lyrics|default|blank|presentation|slides?)$/i;

  groups.forEach((group, groupIndex) => {
    const slideEntries = (group.slides ?? [])
      .map((slide) => ({
        label: cleanText(slide.label),
        text: (slide.textElements ?? [])
          .map((element) => cleanText(element.plainText))
          .filter(Boolean)
          .join('\n')
          .trim(),
      }))
      .filter((slide) => slide.text);
    if (slideEntries.length === 0) return;

    const groupLabel = cleanText(group.groupLabel);
    const sectionIds: string[] = [];

    if ((!groupLabel || genericGroupLabels.test(groupLabel)) && slideEntries.length > 1) {
      // ProPresenter 7 often stores an entire song in one "Song" group and
      // labels each slide "v1", "Chorus", etc. Split those into real sections.
      slideEntries.forEach((slide, slideIndex) => {
        const id = newId();
        sections.push({
          id,
          label: slide.label || `${groupLabel || `Section ${groupIndex + 1}`} ${slideIndex + 1}`,
          text: slide.text,
          chords: '',
        });
        sectionIds.push(id);
      });
    } else {
      const id = newId();
      sections.push({
        id,
        label: groupLabel || slideEntries[0]!.label || `Section ${groupIndex + 1}`,
        text: slideEntries.map((slide) => slide.text).join('\n\n'),
        chords: '',
      });
      sectionIds.push(id);
    }

    if (group.groupId) sectionIdsByGroupId.set(group.groupId, sectionIds);
  });

  if (sections.length === 0) {
    throw new Error('No lyrics/text were found in this ProPresenter file.');
  }

  const preferredArrangement =
    parsed.arrangements?.find((arrangement) => (arrangement.groupOrder?.length ?? 0) > 0) ?? null;
  let arrangement: string[] = [];
  if (preferredArrangement?.groupOrder) {
    arrangement = preferredArrangement.groupOrder.flatMap((group) =>
      group.groupId ? (sectionIdsByGroupId.get(group.groupId) ?? []) : [],
    );
    if (arrangement.length === 0) {
      warnings.push('A ProPresenter arrangement was found, but its groups did not match the imported sections.');
    }
  }
  if (arrangement.length === 0) arrangement = sections.map((section) => section.id);

  const properties = parsed.properties ?? {};
  const publisher = cleanText(properties.CCLIPublisher);
  const copyrightYear =
    properties.CCLICopyrightYear === undefined || properties.CCLICopyrightYear === null
      ? ''
      : cleanText(String(properties.CCLICopyrightYear));
  const copyright = publisher
    ? `© ${copyrightYear ? `${copyrightYear} ` : ''}${publisher}`
    : copyrightYear
      ? `© ${copyrightYear}`
      : '';

  return {
    title: cleanText(properties.CCLISongTitle) || baseTitle(filename) || 'Imported ProPresenter song',
    author: cleanText(properties.CCLIAuthor) || cleanText(properties.CCLIArtistCredits),
    artist: cleanText(properties.CCLIArtistCredits),
    ccli:
      properties.CCLISongNumber === undefined || properties.CCLISongNumber === null
        ? ''
        : String(properties.CCLISongNumber),
    copyright,
    sections,
    arrangement,
    warnings,
  };
}
