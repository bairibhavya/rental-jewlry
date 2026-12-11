# Gupta’s Bridal Jewellery

This ZIP contains the storefront, scroll-driven opening, collections and a standalone password-protected catalogue dashboard. It runs with Node.js 24 or later and has no npm dependencies.

## Open on your computer

1. Extract the ZIP and open a terminal in the folder containing package.json.
2. Run npm run setup once. Save the generated admin password. The default username is admin. To choose your own, use npm run setup -- yourname.
3. Run npm start.
4. Visit http://localhost:3000 for the website and http://localhost:3000/admin for the dashboard. Keep the terminal open while using the website.

The admin dashboard supports adding, editing and removing jewellery. Choose a JPEG, PNG or WebP photo from the gallery, use the phone camera, or enter a direct HTTPS image URL. The upload limit is 6 MB. Changes persist in data/catalogue.sqlite. Keep the data folder on persistent storage and back it up. Password hashes are stored in data/admin.json and uploaded photos in data/media/. Sessions expire after eight hours and are cleared when the server restarts.

Each product detail includes a WhatsApp enquiry with the selected set’s name, collection and reference number. The four footer icons currently all open Gupta’s Instagram profile. Their URLs can be updated in site/index.html and site/collections.html.

For a hosted installation, use a Node-capable server with persistent storage and an HTTPS reverse proxy. Set BASE_URL to the public HTTPS origin, and set HOST and PORT as needed. The dashboard requires its own credentials, independently of the private version hosted in ChatGPT Sites.

On phones and desktop, the opening follows vertical scroll. The final frame briefly holds before the page continues into the collections. Explore Collections skips the opening. Mobile frames change in discrete steps, including with reduced motion enabled. The sequence never autoplays.

To choose an admin password or replace an existing password, stop the server and run npm run setup -- admin --choose --replace. Enter the password at the hidden prompt, then restart the server with npm start.
