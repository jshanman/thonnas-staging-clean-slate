# Using `npm link` to run the CLI from source

When you run `thonnas`, your shell uses the first `thonnas` in `PATH`. If that comes from a different Node than the one you used for `npm link`, you can get "No such file or directory" (e.g. a broken or stale symlink in nvm's bin).

**Do this so the linked CLI is the one that runs:**

1. **Use the same Node for link and for running**  
   Use the Node that is first in your `PATH` when you run `npm link`:

   ```bash
   cd /path/to/thonnas-cli/components/cli-node-thonnas-cli
   node --version   # e.g. v25.7.0 from nvm
   npm run build
   npm link
   ```

   If you use **nvm**, run the above with nvm’s node active (`nvm use` or your default). Then `npm link` will put `thonnas` in nvm’s global bin (e.g. `~/.nvm/versions/node/v25.7.0/bin/thonnas`), and that will be the one your shell finds.

2. **If you already have a broken `thonnas` in nvm’s bin**  
   Remove it, then link again with that same node:

   ```bash
   rm -f "$(dirname $(which node))/thonnas"
   # or: rm -f ~/.nvm/versions/node/v25.7.0/bin/thonnas
   cd /path/to/thonnas-cli/components/cli-node-thonnas-cli
   npm link
   ```

3. **Confirm which `thonnas` is used**  
   After linking:

   ```bash
   which thonnas
   thonnas --version
   ```

   `which thonnas` should be under the same prefix as `which node` (e.g. both under `~/.nvm/versions/node/v25.7.0/bin/`).

**To switch back to the published CLI:** run `npm install -g @thonnas/cli` (or re-run the install-beta script) with the same node.

