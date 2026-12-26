# Artha OS for Termux

Install Termux from F-Droid. Download ArthaOS-Android.zip into Downloads. Run the following in Termux, accepting the Android storage prompt.

```sh
pkg install nodejs unzip git
termux-setup-storage
cd ~
unzip ~/storage/downloads/ArthaOS-Android.zip
cd ~/ArthaOS
bash start.sh
```

Choose y to allow the local server to access Documents/Astra for this session. Android grants Termux broader shared storage access. The app limits file operations to this dedicated workspace. Choose n to use browser storage only. Enter your own new Groq key at the hidden prompt or press Enter for files only. Open the private localhost link printed by Termux. Never share this link. Select + → Android folder. Reopen the original link if you refresh. Use Ctrl+C to stop the server.

For a shallow public Git clone, use a second Termux session in ~/ArthaOS and run `bash clone.sh owner/repository`. Reopen Android folder to refresh the listing. Git metadata is hidden in the file manager. Inspect imported code before using it. No imported programs run automatically.

The localhost package provides chat, files, GitHub snapshots, skills and local tools. Public HTTPS page reading and web search are supported. Hosted image and transcript functions are unavailable. Public queries can go to Brave Search, DuckDuckGo or Wikipedia. Selected passages go to Groq for drafting and checking. Chats and saved memories stay in the browser for this origin. Artha asks for workspace access per task. Selected file excerpts and command results go to Groq. Existing file edits and deletions require confirmation. Shell commands run on temporary copies inside the browser. They cannot run Termux commands. Sending a message transmits selected context to Groq. Keep private data out of prompts.
