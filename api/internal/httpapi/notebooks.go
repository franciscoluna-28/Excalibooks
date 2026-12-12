package httpapi

import (
	"encoding/json"
	"log"
	"net/http"
	"strings"

	gonanoid "github.com/matoous/go-nanoid/v2"

	"excalibooks/api/internal/domain"
	"excalibooks/api/internal/store"
)

const (
	pagesPerNotebook   = 200
	maxCreateBodyBytes = 64 << 10
)

var emptyScene = json.RawMessage(`{"type":"excalidraw","version":2,"source":"excalibooks","elements":[],"appState":{},"files":{}}`)

type createNotebookInput struct {
	DisplayName string `json:"display_name" validate:"required,max=255"`
}

func (s *Server) CreateNotebook(w http.ResponseWriter, r *http.Request) {
	createNotebook(s.deps, w, r)
}

func createNotebook(deps Deps, w http.ResponseWriter, r *http.Request) {
	var input createNotebookInput
	if !decodeJSON(w, r, &input, maxCreateBodyBytes) {
		return
	}
	input.DisplayName = strings.TrimSpace(input.DisplayName)
	if err := validate.Struct(input); err != nil {
		writeError(w, http.StatusBadRequest, validationMessage(err))
		return
	}

	notebookID, err := gonanoid.New()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not create notebook")
		return
	}

	var created domain.Notebook
	err = deps.Store.WithTx(r.Context(), func(tx *store.Store) error {
		var err error
		created, err = tx.Notebooks.Create(r.Context(), domain.Notebook{
			ID:          notebookID,
			UserID:      deps.UserID,
			DisplayName: input.DisplayName,
		})
		if err != nil {
			return err
		}

		pages := make([]domain.NotebookPage, pagesPerNotebook)
		for i := range pages {
			pageID, err := gonanoid.New()
			if err != nil {
				return err
			}
			pages[i] = domain.NotebookPage{
				ID:         pageID,
				NotebookID: created.ID,
				PageNumber: i + 1,
				Content:    emptyScene,
			}
		}
		return tx.Pages.BulkCreate(r.Context(), pages)
	})
	if err != nil {
		log.Printf("create notebook: %v", err)
		writeError(w, http.StatusInternalServerError, "could not create notebook")
		return
	}

	writeJSON(w, http.StatusCreated, Notebook{
		NotebookId:  created.ID,
		DisplayName: created.DisplayName,
		CreatedAt:   created.CreatedAt,
		EditedAt:    created.EditedAt,
	})
}
