import { Editor, FileManager, TFile, Vault } from 'obsidian';
import { HEADING_REGEX, BULLET_REGEX } from './constants';
import MomentDateRegex from './moment-date-regex';
import { NotePlaceholders } from './placeholder';
import { NoteRefactorSettings } from './settings';
export type ReplaceMode = 'split' | 'replace-selection' | 'replace-headings';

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

    async replaceContent(fileName: string, filePath: string, doc:Editor, currentNote: TFile, content: string, originalContent: string, mode: ReplaceMode): Promise<void> {
        const transclude = this.settings.transcludeByDefault ? '!' : '';
        const link = await this.markdownLink(filePath);
        const currentNoteLink = await this.markdownLink(currentNote.path);
        let contentToInsert = transclude + link;
        
        contentToInsert = this.templatedContent(contentToInsert, this.settings.noteLinkTemplate, currentNote.basename, currentNoteLink, fileName, link, '', content);

        if(mode === 'split'){ 
            this.removeNoteRemainder(doc, contentToInsert);
        } else if(mode === 'replace-selection') {
            doc.replaceSelection(contentToInsert);
        } else if(mode === 'replace-headings'){
          doc.setValue(doc.getValue().replace(originalContent, contentToInsert));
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
      return content.split('\n');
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

    contentSplitByBullet(doc:Editor): {notes: string[][], contentAfterList: string} {
      const content = this.noteRemainder(doc);
      const matches: string[][] = [];
      let bulletMatch: string[] = [];
      let listStarted = false;
      let initialIndent = -1;
      let contentAfterList = '';
      let contentAfterListStartIndex = -1;


      const firstBulletIndex = content.findIndex(line => BULLET_REGEX.test(line));
      if (firstBulletIndex === -1) {
        return {notes: [], contentAfterList: ''};
      }

      const listAndFollowingContent = content.slice(firstBulletIndex);

      for (const [i, line] of listAndFollowingContent.entries()) {
        const isBullet = BULLET_REGEX.test(line);
        const lineIndentMatch = line.match(/^\s*/);
        const lineIndent = lineIndentMatch ? lineIndentMatch[0].length : 0;

        if (isBullet) {
          if (!listStarted) {
            listStarted = true;
            initialIndent = lineIndent;
          }

          if (lineIndent === initialIndent) { // New top-level item
            if (bulletMatch.length > 0) {
              matches.push(bulletMatch);
            }
            bulletMatch = [line];
          } else { // nested item
            if (bulletMatch.length > 0) {
              bulletMatch.push(line);
            }
          }
        } else if (listStarted && (line.trim() === '' || lineIndent > initialIndent)) { // empty line within list or indented content
          if (bulletMatch.length > 0) {
            bulletMatch.push(line);
          }
        } else if (listStarted) { // End of list
          contentAfterListStartIndex = firstBulletIndex + i;
          break; // exit loop
        }
      }

      if (bulletMatch.length > 0) {
        matches.push(bulletMatch);
      }

      if(contentAfterListStartIndex > -1) {
        contentAfterList = content.slice(contentAfterListStartIndex).join('\n');
      }

      return {notes: matches, contentAfterList: contentAfterList};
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