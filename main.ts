import { Plugin } from "obsidian";

export default class WorkbenchDragPathPlugin extends Plugin {
  async onload() {
    console.log("Workbench Drag Path loaded");
  }

  onunload() {
    console.log("Workbench Drag Path unloaded");
  }
}

