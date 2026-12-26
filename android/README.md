# Astra OS for Termux

Install Termux from F-Droid. Download AstraOS-Android.zip into Downloads. Run the following in Termux, accepting the Android storage prompt.

```sh
pkg install nodejs unzip git
termux-setup-storage
cd ~
unzip ~/storage/downloads/AstraOS-Android.zip
cd ~/AstraOS
bash start.sh
```

Choose y to allow the local server to access Documents/Astra for this session. Android grants Termux broader shared storage access. The app limits file operations to this dedicated workspace. Choose n to use browser storage only. Enter your own new Groq key at the hidden prompt or press Enter for files only. Open the private localhost link printed by Termux. Never share this link. Select Files → Android folder. Reopen the original link if you refresh. Use Ctrl+C to stop the server.

For a shallow public Git clone, use a second Termux session in ~/AstraOS and run `bash clone.sh owner/repository`. Reopen Android folder to refresh the listing. Git metadata is hidden in the file manager. Inspect imported code before using it. No imported programs run automatically.

The localhost package provides chat, files, GitHub snapshots, skills and local tools. Hosted image, search and transcript functions are unavailable. Chats and saved memories stay in the browser for this origin. File content enters a chat only after you review the draft and press Send. Sending a message transmits selected context to Groq. Keep private data out of prompts.
