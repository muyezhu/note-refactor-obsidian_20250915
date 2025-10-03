import { Editor, FileManager, TFile, Vault } from 'obsidian';
import { HEADING_REGEX } from './constants';
import MomentDateRegex from './moment-date-regex';
import { NotePlaceholders } from './placeholder';
import { NoteRefactorSettings } from './settings';
export type ReplaceMode = 'split' | 'replace-selection' | 'replace-headings';

export interface ReplacementOptions {
    originalContent?: string;
    transform?: (link: string) => string;
}

export interface ListSplitItem {
    originalLines: string[];
    sanitizedLines: string[];
    prefix: string;
}

export default class NRDoc {
    private settings: NoteRefactorSettings;
    private templatePlaceholders: NotePlaceholders;
    private momentRegex: MomentDateRegex;
    private vault: Vault;
    private fileManager: FileManager;
    
    constructor(settings: NoteRefactorSettings, vault: Vault, fileManager: FileManager){
        this.settings = settings;
        this.vault = vault;
        this.fileManager = fileManager;
        this.templatePlaceholders = new NotePlaceholders();
        this.momentRegex = new MomentDateRegex();
    }

    removeNoteRemainder(doc:Editor, text:string): void {
        const currentLine = doc.getCursor();
        const endPosition = doc.offsetToPos(doc.getValue().length);
        doc.replaceRange(text, currentLine, endPosition);
    }

    async replaceContent(fileName: string, filePath: string, doc:Editor, currentNote: TFile, content: string, originalContent: string, mode: ReplaceMode, replacementOptions?: ReplacementOptions): Promise<void> {
        const transclude = this.settings.transcludeByDefault ? '!' : '';
        const link = await this.markdownLink(filePath);
        const currentNoteLink = await this.markdownLink(currentNote.path);
        let contentToInsert = transclude + link;

        contentToInsert = this.templatedContent(contentToInsert, this.settings.noteLinkTemplate, currentNote.basename, currentNoteLink, fileName, link, '', content);

        if(replacementOptions?.transform){
            contentToInsert = replacementOptions.transform(contentToInsert);
        }

        const originalText = replacementOptions?.originalContent ?? originalContent;

        if(mode === 'split'){
            this.removeNoteRemainder(doc, contentToInsert);
        } else if(mode === 'replace-selection') {
            doc.replaceSelection(contentToInsert);
        } else if(mode === 'replace-headings'){
          doc.setValue(doc.getValue().replace(originalText, contentToInsert));
        }
    }

    async markdownLink(filePath: string){
      const file = await this.vault.getMarkdownFiles().filter(f => f.path === filePath)[0];
      const link = await this.fileManager.generateMarkdownLink(file, '', '', '');
      return link;
    }

    templatedContent(input: string, template: string, currentNoteTitle: string, currentNoteLink: string, newNoteTitle: string, newNoteLink: string, newNotePath: string, newNoteContent: string): string {
      if(template === undefined || template === ''){
        return input;
      }
      let output = template;
      output = this.momentRegex.replace(output);
      output = this.templatePlaceholders.title.replace(output, currentNoteTitle);
      output = this.templatePlaceholders.link.replace(output, currentNoteLink);
      output = this.templatePlaceholders.newNoteTitle.replace(output, newNoteTitle);
      output = this.templatePlaceholders.newNoteLink.replace(output, newNoteLink);
      output = this.templatePlaceholders.newNoteContent.replace(output, newNoteContent);
      output = this.templatePlaceholders.newNotePath.replace(output, newNotePath);
      return output;
    }

    selectedContent(doc:Editor): string[] {
      const selectedText = doc.getSelection()
      const trimmedContent = selectedText.trim();
      return trimmedContent.split('\n')
    }

    noteRemainder(doc:Editor): string[] {
      doc.setCursor(doc.getCursor().line, 0);
      const currentLine = doc.getCursor();
      const endPosition = doc.offsetToPos(doc.getValue().length);
      const content = doc.getRange(currentLine, endPosition);
      const trimmedContent = content.trim();
      return trimmedContent.split('\n');
    }

    selectedContentRaw(doc: Editor): string[] {
      const selectedText = doc.getSelection();
      if(!selectedText || selectedText.length === 0){
        return [];
      }
      return normalizeLineEndings(selectedText).split('\n');
    }

    noteRemainderRaw(doc: Editor): string[] {
      doc.setCursor(doc.getCursor().line, 0);
      const currentLine = doc.getCursor();
      const endPosition = doc.offsetToPos(doc.getValue().length);
      const content = doc.getRange(currentLine, endPosition);
      if(!content || content.length === 0){
        return [];
      }
      return normalizeLineEndings(content).split('\n');
    }

    contentSplitByList(doc: Editor, mode: ReplaceMode): ListSplitItem[] {
      const content = mode === 'split' ? this.noteRemainderRaw(doc) : this.selectedContentRaw(doc);
      return this.splitListLines(content);
    }

    splitListLines(lines: string[]): ListSplitItem[] {
      if(!lines || lines.length === 0){
        return [];
      }

      const items: ParsedListItem[] = [];
      let current: ParsedListItem | null = null;
      let baseIndent: number | null = null;

      lines.forEach((line, index) => {
        const normalizedLine = line.replace(/\r/g, '');
        const match = normalizedLine.match(LIST_ITEM_REGEX);
        const indent = match ? visualIndent(match[1]) : visualIndent(leadingWhitespace(normalizedLine));
        const isTopLevel = !!match && (baseIndent === null || indent <= baseIndent);

        if(isTopLevel){
          if(current && current.originalLines.length > 0){
            items.push(current);
          }
          if(baseIndent === null){
            baseIndent = indent;
          }
          const prefix = match[0];
          const contentStart = normalizedLine.slice(prefix.length);
          const sanitizedFirstLine = sanitizeFirstLine(contentStart);
          current = {
            originalLines: [normalizedLine],
            sanitizedLines: [sanitizedFirstLine],
            prefix,
            baseIndent: baseIndent ?? 0
          };
        } else if(current){
          current.originalLines.push(normalizedLine);
          current.sanitizedLines.push(sanitizeContinuationLine(normalizedLine, current));
        } else if(normalizedLine.trim().length > 0){
          // Non list content before the first list item should be ignored for splitting purposes.
        }

        if(index === lines.length - 1 && current && current.originalLines.length > 0){
          items.push(current);
        }
      });

      return items.map(finalizeParsedItem).filter(item => item.sanitizedLines.length > 0);
    }

    contentSplitByHeading(doc:Editor, headingLevel: number): string[][] {
      const content = doc.getValue().split('\n');
      const parentHeading = new Array(headingLevel).join('#') + ' ';
      const heading = new Array(headingLevel + 1).join('#') + ' ';
      const matches: string[][] = [];
      let headingMatch: string[] = [];
      content.forEach((line, i) => {
        if(line.startsWith(heading)){
          if(headingMatch.length > 0) {
            matches.push(headingMatch);
            headingMatch = [];
            headingMatch.push(line);
          } else {
            headingMatch.push(line);
          }
        } else if(headingMatch.length > 0 && !line.startsWith(parentHeading)  ){
          headingMatch.push(line);
        } else if(headingMatch.length > 0) {
          matches.push(headingMatch);
          headingMatch = [];
        }
        //Making sure the last headingMatch array is added to the matches
        if(i === content.length - 1 && headingMatch.length > 0){
          matches.push(headingMatch);
        }
      });
      return matches;
    }
  
    
    noteContent(firstLine:string, contentArr:string[], contentOnly?:boolean): string {
      if(this.settings.includeFirstLineAsNoteHeading){
        //Replaces any non-word characters whitespace leading the first line to enforce consistent heading format from setting
        const headingBaseline = firstLine.replace(HEADING_REGEX, '');
        //Adds formatted heading into content array as first item. 
        //Trimming allows for an empty heading format. 
        contentArr.unshift(`${this.settings.headingFormat} ${headingBaseline}`.trim());
      } else if(!this.settings.excludeFirstLineInNote || contentOnly){
        //Adds first line back into content if it is not to be included as a header or if the command is content only
        contentArr.unshift(firstLine);
      }
      if(this.settings.normalizeHeaderLevels){
        contentArr = this.normalizeHeadingLevels(contentArr);
      }
      return contentArr.join('\n').trim();
    }

    normalizeHeadingLevels(contentArr:string[]): string[] {
      const minHeadingLevel = Math.min(...contentArr.map(line => this.headingLevel(line)).filter(level => level > 0));
      if(minHeadingLevel > 1) {
        contentArr.forEach((line, i) => {
          const level = this.headingLevel(line);
          if (level > 0) {
            contentArr[i] = line.substr(minHeadingLevel - 1);
          }
        });
      }
      return contentArr;
    }

    headingLevel(line: string): number {
      let headingLevel = 0;
      for (let i = 0; i < line.length; i++) {
        if (line[i] === '#') {
          headingLevel++;
        } else if(line[i] === ' '){
          break;
        } else {
          headingLevel = 0;
          break;
        }
      }
      return headingLevel;
    }
}

interface ParsedListItem {
  originalLines: string[];
  sanitizedLines: string[];
  prefix: string;
  baseIndent: number;
}

const LIST_ITEM_REGEX = /^(\s*)([-+*]|\d+[.)])([\t ]+)/;

function normalizeLineEndings(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

function leadingWhitespace(line: string): string {
  const match = line.match(/^\s*/);
  return match ? match[0] : '';
}

function visualIndent(whitespace: string): number {
  let count = 0;
  for (let i = 0; i < whitespace.length; i++) {
    count += whitespace[i] === '\t' ? 4 : 1;
  }
  return count;
}

function sanitizeFirstLine(content: string): string {
  const trimmed = content.trim();
  return trimmed.length > 0 ? trimmed : '';
}

function sanitizeContinuationLine(line: string, item: ParsedListItem): string {
  if(line.trim().length === 0){
    return '';
  }

  const baseRemoved = removeIndent(line, item.baseIndent);
  const trimmed = baseRemoved.trimStart();
  if(trimmed.length === 0){
    return '';
  }

  const relativeIndent = Math.max(0, visualIndent(leadingWhitespace(line)) - item.baseIndent);
  if(LIST_ITEM_REGEX.test(trimmed)){
    return ' '.repeat(relativeIndent) + trimmed;
  }
  return trimmed;
}

function removeIndent(line: string, indent: number): string {
  if(indent <= 0){
    return line;
  }
  let remaining = indent;
  let index = 0;
  while(index < line.length && remaining > 0){
    const char = line[index];
    if(char === ' '){
      remaining--;
    } else if(char === '\t'){
      remaining -= 4;
    } else {
      break;
    }
    index++;
  }
  return line.slice(index);
}

function finalizeParsedItem(item: ParsedListItem): ListSplitItem {
  const sanitizedLines = item.sanitizedLines.map((line, index) => index === 0 ? line.trim() : line);
  if(sanitizedLines.length === 0){
    return { originalLines: item.originalLines, sanitizedLines, prefix: item.prefix };
  }

  if(!sanitizedLines[0] || sanitizedLines[0].trim().length === 0){
    const replacementIndex = sanitizedLines.findIndex((line, index) => index > 0 && line.trim().length > 0);
    if(replacementIndex > 0){
      const replacement = sanitizedLines.splice(replacementIndex, 1)[0].trim();
      sanitizedLines[0] = replacement;
    } else {
      sanitizedLines[0] = 'Untitled note';
    }
  }

  sanitizedLines[0] = sanitizedLines[0].trim();
  return { originalLines: item.originalLines, sanitizedLines, prefix: item.prefix };
}