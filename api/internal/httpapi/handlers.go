package httpapi

import (
	"encoding/json"
	"errors"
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
	maxUpdateBodyBytes = 4 << 20
)

var emptyScene = json.RawMessage(`{"type":"excalidraw","version":2,"source":"excalibooks","elements":[],"appState":{},"files":{}}`)

type Server struct {
	Unimplemented
	deps Deps
}

func NewServer(deps Deps) *Server {
	return &Server{deps: deps}
}

var _ ServerInterface = (*Server)(nil)

type createNotebookInput struct {
	DisplayName string `json:"display_name" validate:"required,max=255"`
}

type updatePageInput struct {
	Content json.RawMessage `json:"content" validate:"required,jsonobject"`
}

func (s *Server) GetMe(w http.ResponseWriter, r *http.Request) {
	getMe(s.deps, w, r)
}

func getMe(deps Deps, w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, Me{UserId: deps.UserID})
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

func (s *Server) GetNotebookPage(w http.ResponseWriter, r *http.Request, notebookID string, pageNumber int) {
	getNotebookPage(s.deps, w, r, notebookID, pageNumber)
}

func getNotebookPage(deps Deps, w http.ResponseWriter, r *http.Request, notebookID string, pageNumber int) {
	if err := validate.Var(pageNumber, "gte=1,lte=200"); err != nil {
		writeError(w, http.StatusBadRequest, "page_number must be between 1 and 200")
		return
	}

	page, err := deps.Store.Pages.GetForUser(r.Context(), notebookID, pageNumber, deps.UserID)
	switch {
	case errors.Is(err, store.ErrNotFound):
		writeError(w, http.StatusNotFound, "notebook page not found")
		return
	case err != nil:
		log.Printf("get notebook page: %v", err)
		writeError(w, http.StatusInternalServerError, "could not load notebook page")
		return
	}

	var content map[string]any
	if err := json.Unmarshal(page.Content, &content); err != nil {
		log.Printf("decode notebook page content: %v", err)
		writeError(w, http.StatusInternalServerError, "could not load notebook page")
		return
	}

	writeJSON(w, http.StatusOK, NotebookPage{
		NotebookPageId: page.ID,
		PageNumber:     page.PageNumber,
		Content:        content,
		EditedAt:       page.EditedAt,
	})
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
