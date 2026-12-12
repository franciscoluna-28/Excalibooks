package cleanup

import (
	"context"
	"log"
	"time"

	"excalibooks/api/internal/storage"
	"excalibooks/api/internal/store"
)

func Run(ctx context.Context, st *store.Store, objectStorage *storage.S3, interval, grace time.Duration) {
	log.Printf("image cleanup: every %s, grace %s", interval, grace)
	sweep(ctx, st, objectStorage, grace)

	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			sweep(ctx, st, objectStorage, grace)
		}
	}
}

func sweep(ctx context.Context, st *store.Store, objectStorage *storage.S3, grace time.Duration) {
	images, err := st.Images.ClaimExpired(ctx, time.Now().Add(-grace))
	if err != nil {
		log.Printf("image cleanup: claim expired: %v", err)
		return
	}

	for _, image := range images {
		if err := objectStorage.Delete(ctx, image.S3Key); err != nil {
			log.Printf("image cleanup: delete object %s: %v", image.S3Key, err)
		}
	}

	if len(images) > 0 {
		log.Printf("image cleanup: reclaimed %d images", len(images))
	}
}
