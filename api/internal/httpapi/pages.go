package httpapi

import (
	"encoding/json"
	"errors"
	"log"
	"net/http"

	"excalibooks/api/internal/domain"
	"excalibooks/api/internal/store"
)

const maxUpdateBodyBytes = 4 << 20

type updatePageInput struct {
	Content json.RawMessage `json:"content" validate:"required,jsonobject"`
}

func (s *Server) UpdateNotebookPage(w http.ResponseWriter, r *http.Request, notebookID string, pageNumber int) {
	updateNotebookPage(s.deps, w, r, notebookID, pageNumber)
}

func updateNotebookPage(deps Deps, w http.ResponseWriter, r *http.Request, notebookID string, pageNumber int) {
	var input updatePageInput
	if !decodeJSON(w, r, &input, maxUpdateBodyBytes) {
		return
	}
	if err := validate.Struct(input); err != nil {
		writeError(w, http.StatusBadRequest, validationMessage(err))
		return
	}
	if err := validate.Var(pageNumber, "gte=1,lte=200"); err != nil {
		writeError(w, http.StatusBadRequest, "page_number must be between 1 and 200")
		return
	}

	var page domain.NotebookPage
	err := deps.Store.WithTx(r.Context(), func(tx *store.Store) error {
		exists, err := tx.Notebooks.ExistsForUser(r.Context(), notebookID, deps.UserID)
		if err != nil {
			return err
		}
		if !exists {
			return store.ErrNotFound
		}

		page, err = tx.Pages.UpdateContent(r.Context(), notebookID, pageNumber, input.Content)
		if err != nil {
			return err
		}
		return tx.Notebooks.TouchEditedAt(r.Context(), notebookID)
	})

	switch {
	case errors.Is(err, store.ErrNotFound):
		writeError(w, http.StatusNotFound, "notebook page not found")
		return
	case err != nil:
		log.Printf("update notebook page: %v", err)
		writeError(w, http.StatusInternalServerError, "could not update notebook page")
		return
	}

	writeJSON(w, http.StatusOK, PageMeta{
		NotebookPageId: page.ID,
		PageNumber:     page.PageNumber,
		EditedAt:       page.EditedAt,
	})
}
