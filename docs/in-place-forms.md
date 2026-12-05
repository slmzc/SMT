# In-place forms and toasts (v0.7.46)

- `ActionForm` (components/action-form.tsx) runs a server action, shows its answer as a short toast, redraws the page from fresh data (`router.refresh()`), keeps the scroll position and can reset the form. `SubmitButton` shows a spinner and blocks double presses. Actions return `{ ok, message, at }`; they never redirect.
- Used on Top position holders and Bitcoin wallets. Other pages still use the earlier form handling; they can be moved over one at a time with the same two components.
- `CardFilter` hides cards (`data-card`, `data-search`) with a style rule, so it survives the page redrawing itself.
- `Toaster` lives in the shell: any client code can call `toast(message, ok)`.
- "/" focuses the search box when no field is being typed in.
