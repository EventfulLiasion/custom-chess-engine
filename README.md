# Custom Chess Engine

A browser-based chess game with a custom JavaScript engine, legal move generation, engine evaluation, clocks, move history, hints, sounds, and an analysis-style dashboard.

## Features

- Playable chess board with clean browser UI
- Custom move generator for all major chess rules
- Legal move filtering with king-safety validation
- Check, checkmate, resignation, and game-over handling
- Engine strength slider for faster or deeper play
- Move history, evaluation text, coach feedback, and accuracy graph
- Local audio feedback for moves, captures, and checkmate
- No backend required

## Algorithms and Concepts

- Board-state representation
- Pseudo-legal move generation
- Legal move filtering
- King-safety checks
- Position evaluation
- Search-based engine decision making
- Move ordering and tactical evaluation concepts
- Game loop and UI state management

## Tech Stack

- HTML5
- CSS3
- JavaScript

## Run Locally

The project is a static web app. You can open `index.html` directly in a browser.

For a local server:

```bash
npx serve .
```

Then open the URL printed in the terminal.

## Project Structure

```text
custom-chess-engine/
  index.html
  styles.css
  app.js
  move-self.mp3
  capture.mp3
  checkmate_sound_effect.mp3
```

## GitHub Pages

This project can be deployed with GitHub Pages because it is fully static.

In your GitHub repository:

1. Go to `Settings`
2. Open `Pages`
3. Select the `main` branch
4. Select the repository root as the source
5. Save

GitHub will publish the app from `index.html`.
